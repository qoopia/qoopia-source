/** Qoopia addresses — a Cloudflare Worker at https://address.qoopia.ai that gives an installation a stable public
 * address with no account: no e-mail, no password. The installation proves itself with its own Ed25519 key, made
 * on the computer and never sent anywhere; the address is derived from that key, so asking again returns the same
 * one. The Worker opens a Cloudflare Tunnel that sends https://c-<id>.qoopia.ai to the installation's public
 * listener and hands back the tunnel token; from then on traffic goes computer ⇄ Cloudflare, this Worker is not on
 * the path and may be down without anyone noticing. A daily run removes addresses whose tunnel has been silent for
 * 90 days; the same key brings the same address back.
 * Bindings: CF_TOKEN (secret: Cloudflare Tunnel edit on the account, DNS edit on the zone), ACCOUNT, ZONE, DOMAIN,
 * LIMIT (most installations at once), LIMITER (requests per address per minute). Built with `bun build --target=browser`. */

type Env = {CF_TOKEN: string; ACCOUNT: string; ZONE: string; DOMAIN: string; LIMIT?: string; CF_API?: string;
  LIMITER?: {limit(o: {key: string}): Promise<{success: boolean}>}};
type Tunnel = {id: string; name: string; status?: string; created_at?: string; conns_inactive_at?: string | null};
export type Proof = {key: string; port: number; id: string};

const PREFIX = 'qoopia-install-', QUIET_DAYS = 90;
const enc = new TextEncoder();
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const reply = (v: unknown, status = 200) => Response.json(v, {status, headers: {'cache-control': 'no-store'}});
const refuse = (status: number, error: string, message: string) => reply({error, message}, status);

/** What the installation signs: the operation, its public key, the moment and the local port of its public listener. */
export const message = (op: 'on' | 'off', key: string, at: number, port: number) => `qoopia-address/1 ${op} ${key} ${at} ${port}`;

/** The request is from the holder of `key`, made within five minutes; the id is the first 64 bits of SHA-256(key). */
export async function proof(op: 'on' | 'off', b: {key?: unknown; at?: unknown; port?: unknown; sig?: unknown}): Promise<Proof | string> {
  const key = String(b?.key ?? ''), sig = String(b?.sig ?? ''), at = Number(b?.at), port = Number(b?.port ?? 3739);
  if (!/^[\w-]{43}$/.test(key) || !/^[\w-]{86}$/.test(sig)) return 'key and sig are Ed25519, base64url';
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return 'port is 1024-65535';
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 300_000) return 'the request is more than five minutes off; check the computer clock';
  const raw = fromB64u(key), pub = await crypto.subtle.importKey('raw', raw, {name: 'Ed25519'}, false, ['verify']);
  if (!await crypto.subtle.verify({name: 'Ed25519'}, pub, fromB64u(sig), enc.encode(message(op, key, at, port)))) return 'the signature does not match the key';
  return {key, port, id: hex(await crypto.subtle.digest('SHA-256', raw)).slice(0, 16)};
}

/** The Cloudflare API with the Worker's own token; errors name the route without ids or values. */
function cloudflare(env: Env) {
  return async (route: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET', body?: unknown) => {
    const init: RequestInit = {method, headers: {authorization: 'Bearer ' + env.CF_TOKEN, 'content-type': 'application/json'}};
    if (body !== undefined) init.body = JSON.stringify(body);
    const r = await fetch((env.CF_API ?? 'https://api.cloudflare.com/client/v4') + route, init);
    const j = await r.json().catch(() => ({})) as {success?: boolean; result?: any};
    if (!j.success) throw new Error(`cloudflare ${method} ${route.split('?')[0]!.replace(/[0-9a-f-]{16,}/g, ':id')}`);
    return j.result;
  };
}
type Api = ReturnType<typeof cloudflare>;
const tunnels = (env: Env) => `/accounts/${env.ACCOUNT}/cfd_tunnel`, records = (env: Env) => `/zones/${env.ZONE}/dns_records`;
const host = (env: Env, id: string) => `c-${id}.${env.DOMAIN}`;

async function ours(env: Env, api: Api): Promise<Tunnel[]> {
  const all: Tunnel[] = [];
  for (let page = 1; ; page++) {
    const rows = await api(`${tunnels(env)}?is_deleted=false&per_page=100&page=${page}`) as Tunnel[];
    all.push(...rows.filter(t => t.name.startsWith(PREFIX)));
    if (rows.length < 100) return all;
  }
}
const find = async (env: Env, api: Api, id: string) => ((await api(`${tunnels(env)}?is_deleted=false&name=${PREFIX}${id}`)) as Tunnel[])[0];

async function open(env: Env, api: Api, p: Proof) {
  let t = await find(env, api, p.id);
  if (!t) {
    if ((await ours(env, api)).length >= Number(env.LIMIT ?? 900)) return refuse(503, 'FULL', 'no new addresses today; try tomorrow');
    t = await api(tunnels(env), 'POST', {name: PREFIX + p.id, config_src: 'cloudflare'}) as Tunnel;
  }
  const name = host(env, p.id), target = `${t.id}.cfargotunnel.com`;
  await api(`${tunnels(env)}/${t.id}/configurations`, 'PUT', {config: {ingress: [{hostname: name, service: `http://127.0.0.1:${p.port}`}, {service: 'http_status:404'}]}});
  const rec = ((await api(`${records(env)}?type=CNAME&name=${name}`)) as {id: string; content: string}[])[0];
  if (!rec) await api(records(env), 'POST', {type: 'CNAME', name, content: target, proxied: true, comment: 'qoopia installation'});
  else if (rec.content !== target) await api(`${records(env)}/${rec.id}`, 'PATCH', {content: target, proxied: true});
  return reply({url: `https://${name}`, token: await api(`${tunnels(env)}/${t.id}/token`)});
}
async function close(env: Env, api: Api, id: string, t?: Tunnel) {
  for (const r of (await api(`${records(env)}?type=CNAME&name=${host(env, id)}`)) as {id: string}[]) await api(`${records(env)}/${r.id}`, 'DELETE');
  if (!t) return;
  await api(`${tunnels(env)}/${t.id}/connections`, 'DELETE').catch(() => null);
  await api(`${tunnels(env)}/${t.id}`, 'DELETE');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/' && req.method === 'GET') return new Response('Qoopia addresses. An installation asks for its address with: qoopia tunnel on\n');
    if (url.pathname !== '/v1/address' || (req.method !== 'POST' && req.method !== 'DELETE')) return refuse(404, 'NOT_FOUND', 'POST or DELETE /v1/address');
    if (env.LIMITER && !(await env.LIMITER.limit({key: req.headers.get('cf-connecting-ip') ?? 'local'})).success) return refuse(429, 'BUSY', 'too many requests; try in a minute');
    const op = req.method === 'POST' ? 'on' : 'off', p = await proof(op, await req.json().catch(() => ({})) as Record<string, unknown>);
    if (typeof p === 'string') return refuse(400, 'INVALID_INPUT', p);
    const api = cloudflare(env);
    try {
      if (op === 'on') return await open(env, api, p);
      await close(env, api, p.id, await find(env, api, p.id));
      return reply({ok: true});
    } catch (e) { return refuse(502, 'UNAVAILABLE', `the address service could not finish (${String((e as Error).message)}); try again`); }
  },
  /** Daily: addresses whose tunnel has been silent for 90 days go; the same key brings the same address back. */
  async scheduled(_: unknown, env: Env): Promise<void> {
    const api = cloudflare(env), now = Date.now();
    for (const t of await ours(env, api)) {
      const since = Date.parse(t.conns_inactive_at ?? t.created_at ?? '');
      if (t.status !== 'healthy' && t.status !== 'degraded' && now - since > QUIET_DAYS * 86_400_000) await close(env, api, t.name.slice(PREFIX.length), t);
    }
  },
};
