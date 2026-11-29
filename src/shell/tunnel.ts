/** `qoopia tunnel on|off|status`: a stable public address for ChatGPT and claude.ai, with no account. The
 * installation's passport is an Ed25519 key made here (`install.key`, readable by this user only); the address
 * service derives the address from it and returns a Cloudflare Tunnel token, which `cloudflared` (a pinned,
 * checksum-verified download) uses to carry https://c-<id>.qoopia.ai to the public listener — the one that has
 * no owner operations. `off` stops the tunnel and gives the address back; `on` again restores the same address. */
import {createPrivateKey, createPublicKey, generateKeyPairSync, sign} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {message} from './address.ts';
import {paths, service, settingsOf} from './package.ts';

type Paths = ReturnType<typeof paths>;
export const ADDRESS = 'https://address.qoopia.ai', PUBLIC_PORT = 3739;
const GH = 'https://github.com/cloudflare/cloudflared/releases/download/2026.11.0/';
export const CLOUDFLARED: Record<string, {url: string; sha256: string; tgz?: boolean}> = {
  'darwin-arm64': {url: GH + 'cloudflared-darwin-arm64.tgz', sha256: '8c2f90277ef06a6080bb40b964d33f09f1188102f8798f2e344174b6cf41accf', tgz: true},
  'linux-x64': {url: GH + 'cloudflared-linux-amd64', sha256: '51f7c68b57ed7269164075d7e789efce5b59355982f06392deeb037d982a51fd'},
};
const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');

/** The installation's key: made once, kept beside the data; the public half is sent, the private half never. */
export function passport(p: Paths) {
  const file = path.join(p.data, 'install.key');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(p.data, {recursive: true, mode: 0o700});
    fs.writeFileSync(file, generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'pem'}), {mode: 0o600, flag: 'wx'});
  }
  const priv = createPrivateKey(fs.readFileSync(file));
  return {priv, key: b64u(createPublicKey(priv).export({type: 'spki', format: 'der'}).subarray(-32))};
}
/** One signed request to the address service. */
export async function ask(p: Paths, op: 'on' | 'off') {
  const {priv, key} = passport(p), at = Date.now(), port = PUBLIC_PORT;
  const sig = b64u(sign(null, Buffer.from(message(op, key, at, port)), priv));
  const r = await fetch(String(settingsOf(p).address_service ?? ADDRESS) + '/v1/address', {method: op === 'on' ? 'POST' : 'DELETE',
    headers: {'content-type': 'application/json'}, body: JSON.stringify({key, at, port, sig}), signal: AbortSignal.timeout(60_000)});
  const j = await r.json().catch(() => ({message: `the address service answered ${r.status}`})) as {url?: string; token?: string; ok?: boolean; message?: string};
  if (!r.ok) throw new Error(j.message ?? `the address service answered ${r.status}`);
  return j;
}
/** cloudflared for this computer, downloaded once and kept only if its SHA-256 is the pinned one. */
async function cloudflared(p: Paths) {
  const target = `${process.platform}-${process.arch}`, a = CLOUDFLARED[target];
  if (!a) throw new Error(`no tunnel program for ${target}`);
  const bin = path.join(p.app, 'cloudflared-' + a.sha256.slice(0, 12));
  if (fs.existsSync(bin)) return bin;
  const bytes = new Uint8Array(await (await fetch(a.url, {signal: AbortSignal.timeout(300_000)})).arrayBuffer());
  if (new Bun.CryptoHasher('sha256').update(bytes).digest('hex') !== a.sha256) throw new Error('the tunnel program download does not match its checksum');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qoopia-cloudflared-'));
  try {
    if (a.tgz) {
      fs.writeFileSync(path.join(tmp, 'a.tgz'), bytes);
      if (Bun.spawnSync(['tar', '-xzf', path.join(tmp, 'a.tgz'), '-C', tmp]).exitCode !== 0) throw new Error('could not unpack the tunnel program');
    } else fs.writeFileSync(path.join(tmp, 'cloudflared'), bytes);
    fs.mkdirSync(p.app, {recursive: true, mode: 0o700});
    fs.copyFileSync(path.join(tmp, 'cloudflared'), bin + '.tmp');
    fs.chmodSync(bin + '.tmp', 0o755);
    fs.renameSync(bin + '.tmp', bin);
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
  return bin;
}
const state = (p: Paths): {url: string; bin: string} | null => { try { return JSON.parse(fs.readFileSync(p.tunnel, 'utf8')); } catch { return null; } };

export async function tunnel(p: Paths, sub: string) {
  if (sub === 'on') {
    const r = await ask(p, 'on');
    if (!r.url || !r.token) throw new Error('the address service gave no address');
    const bin = await cloudflared(p);
    fs.writeFileSync(p.tunnelToken, r.token, {mode: 0o600});
    fs.writeFileSync(p.tunnel, JSON.stringify({url: r.url, bin}), {mode: 0o600});
    service(p, 'install');
    return {url: r.url, mcp: r.url + '/mcp', next: 'Add this MCP address as a connector in ChatGPT or claude.ai, then approve the connection in qoopia open.'};
  }
  if (sub === 'off') {
    const was = state(p);
    for (const f of [p.tunnel, p.tunnelToken]) fs.rmSync(f, {force: true});
    service(p, 'install');
    if (was) await ask(p, 'off');
    return {off: true, url: was?.url ?? null, note: 'qoopia tunnel on brings the same address back'};
  }
  const s = state(p);
  const reachable = s ? await fetch(s.url + '/health', {signal: AbortSignal.timeout(10_000)}).then(r => r.ok, () => false) : false;
  return {url: s?.url ?? null, mcp: s ? s.url + '/mcp' : null, reachable};
}
