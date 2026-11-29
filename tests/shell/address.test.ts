/** The address service against a fake Cloudflare API, and the installation asking it: the address follows the
 * key, a forged, stale or replayed request is refused, `off` gives everything back, the cap holds, and the daily
 * run removes only addresses silent for 90 days. Synthetic only. */
import {afterAll, expect, test} from 'bun:test';
import {generateKeyPairSync, sign} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker, {message} from '../../src/shell/address.ts';
import {ask, passport} from '../../src/shell/tunnel.ts';
import {paths, service} from '../../src/shell/package.ts';

type T = {id: string; name: string; status: string; created_at: string; conns_inactive_at: string | null; ingress?: unknown};
const tunnels = new Map<string, T>(), records = new Map<string, {id: string; name: string; content: string}>();
const ok = (result: unknown) => Response.json({success: true, result});
const cf = Bun.serve({port: 0, hostname: '127.0.0.1', fetch: async req => {
  const u = new URL(req.url), parts = u.pathname.split('/').filter(Boolean), body = req.method === 'GET' ? null : await req.json().catch(() => null) as any;
  if (parts[0] === 'accounts' && parts[2] === 'cfd_tunnel') {
    const t = parts[3] ? tunnels.get(parts[3]) : undefined;
    if (!parts[3] && req.method === 'GET') {
      const all = [...tunnels.values()].filter(x => !u.searchParams.get('name') || x.name === u.searchParams.get('name'));
      const page = Number(u.searchParams.get('page') ?? 1), per = Number(u.searchParams.get('per_page') ?? 100);
      return ok(all.slice((page - 1) * per, page * per));
    }
    if (!parts[3] && req.method === 'POST') { const n = {id: crypto.randomUUID(), name: body.name, status: 'inactive', created_at: new Date().toISOString(), conns_inactive_at: null}; tunnels.set(n.id, n); return ok(n); }
    if (!t) return Response.json({success: false}, {status: 404});
    if (parts[4] === 'configurations') { t.ingress = body.config.ingress; return ok({}); }
    if (parts[4] === 'token') return ok('token-of-' + t.id);
    if (parts[4] === 'connections') return ok(null);
    if (req.method === 'DELETE') { tunnels.delete(t.id); return ok(t); }
  }
  if (parts[0] === 'zones' && parts[2] === 'dns_records') {
    if (!parts[3] && req.method === 'GET') return ok([...records.values()].filter(r => r.name === u.searchParams.get('name')));
    if (!parts[3] && req.method === 'POST') { const r = {id: crypto.randomUUID(), name: body.name, content: body.content}; records.set(r.id, r); return ok(r); }
    const r = records.get(parts[3]!);
    if (r && req.method === 'PATCH') { r.content = body.content; return ok(r); }
    if (r && req.method === 'DELETE') { records.delete(r.id); return ok(r); }
  }
  return Response.json({success: false}, {status: 404});
}});
const env = {CF_TOKEN: 'synthetic', ACCOUNT: 'acc', ZONE: 'zone', DOMAIN: 'qoopia.test', LIMIT: '3', CF_API: `http://127.0.0.1:${cf.port}`};
const addressService = Bun.serve({port: 0, hostname: '127.0.0.1', fetch: req => worker.fetch(req, env)});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-address-'));
afterAll(() => { cf.stop(true); addressService.stop(true); fs.rmSync(dir, {recursive: true, force: true}); });

/** An installation in its own folder, pointed at the test service. */
function install(name: string) {
  const p = paths(path.join(dir, name));
  fs.mkdirSync(p.data, {recursive: true});
  fs.writeFileSync(p.settings, JSON.stringify({address_service: `http://127.0.0.1:${addressService.port}`}));
  return p;
}
const call = (method: string, body: unknown) => worker.fetch(new Request('http://x/v1/address', {method, body: JSON.stringify(body)}), env);
function signed(op: 'on' | 'off', at = Date.now()) {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const key = publicKey.export({type: 'spki', format: 'der'}).subarray(-32).toString('base64url');
  return {key, at, port: 3739, sig: sign(null, Buffer.from(message(op, key, at, 3739)), privateKey).toString('base64url')};
}

test('the address follows the key: asking twice gives the same address, one tunnel and one name', async () => {
  const p = install('a');
  const first = await ask(p, 'on'), again = await ask(p, 'on');
  expect(first.url).toMatch(/^https:\/\/c-[0-9a-f]{16}\.qoopia\.test$/);
  expect(again).toEqual(first);
  expect(tunnels.size).toBe(1);
  const t = [...tunnels.values()][0]!;
  expect(first.token).toBe('token-of-' + t.id);
  expect(t.ingress).toEqual([{hostname: first.url!.slice(8), service: 'http://127.0.0.1:3739'}, {service: 'http_status:404'}]);
  expect([...records.values()]).toEqual([expect.objectContaining({name: first.url!.slice(8), content: t.id + '.cfargotunnel.com'})]);
  expect(fs.statSync(path.join(p.data, 'install.key')).mode & 0o777).toBe(0o600);
  expect(passport(p).key).toBe(passport(p).key);
});

test('a forged, stale or replayed request is refused', async () => {
  const good = signed('on');
  expect((await call('POST', {...good, sig: signed('on').sig})).status).toBe(400);
  expect((await call('POST', signed('on', Date.now() - 600_000))).status).toBe(400);
  expect((await call('DELETE', good)).status).toBe(400);
  expect((await call('POST', {...good, port: 22})).status).toBe(400);
  expect((await worker.fetch(new Request('http://x/v1/other', {method: 'POST'}), env)).status).toBe(404);
});

test('off gives the address back; on brings the same one', async () => {
  const p = install('a'), url = (await ask(p, 'on')).url;
  expect(await ask(p, 'off')).toEqual({ok: true});
  expect(tunnels.size).toBe(0);
  expect(records.size).toBe(0);
  expect((await ask(p, 'on')).url).toBe(url);
});

test('the cap holds for new installations; one already given keeps working', async () => {
  for (const n of ['b', 'c']) await ask(install(n), 'on');
  expect(tunnels.size).toBe(3);
  await expect(ask(install('d'), 'on')).rejects.toThrow(/no new addresses/);
  expect((await ask(install('b'), 'on')).url).toMatch(/^https:\/\/c-/);
});

test('the daily run removes only addresses silent for 90 days', async () => {
  const [a, b, c] = [...tunnels.values()];
  a!.status = 'down'; a!.conns_inactive_at = new Date(Date.now() - 91 * 86_400_000).toISOString();
  b!.status = 'down'; b!.conns_inactive_at = new Date(Date.now() - 5 * 86_400_000).toISOString();
  c!.status = 'healthy'; c!.created_at = new Date(Date.now() - 400 * 86_400_000).toISOString();
  await worker.scheduled(null, env);
  expect([...tunnels.keys()].sort()).toEqual([b!.id, c!.id].sort());
  expect(records.size).toBe(2);
});

test('with an address the service names it and runs the tunnel; without one both are gone', () => {
  if (process.platform !== 'linux') return;
  const p = install('svc'), units = path.join(dir, 'systemd-home'), was = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = units;
  try {
    fs.writeFileSync(p.tunnel, JSON.stringify({url: 'https://c-0123456789abcdef.qoopia.test', bin: '/opt/cloudflared'}));
    service(p, 'install', '/opt/qoopia');
    const unit = (f: string) => fs.readFileSync(path.join(units, 'systemd/user', f), 'utf8');
    expect(unit('qoopia.service')).toContain('Environment=QOOPIA_PUBLIC_URL=https://c-0123456789abcdef.qoopia.test');
    expect(unit('qoopia-tunnel.service')).toContain(`ExecStart=/opt/cloudflared tunnel --no-autoupdate run --token-file ${p.tunnelToken}`);
    fs.rmSync(p.tunnel);
    service(p, 'install', '/opt/qoopia');
    expect(unit('qoopia.service')).not.toContain('QOOPIA_PUBLIC_URL');
    expect(fs.existsSync(path.join(units, 'systemd/user/qoopia-tunnel.service'))).toBe(false);
  } finally { if (was === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = was; }
});

