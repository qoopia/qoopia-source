/** `qoopia open` and `qoopia desktop`: the owner's dashboard (`/status` of the server, plan С9) with a one-time code
 * that signs this browser or the Mac app in. On a computer that uses another server (remote.json) the code comes
 * from that server; here, the installation is first set up or moved to this version. */
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {VERSION} from '../core/version.ts';
import {admin, find5, paths, remote, settingsOf, setup} from './package.ts';

type Paths = ReturnType<typeof paths>;
export type Opened = {url: string} | {error: string; message: string; fallback?: string};

/** The 5.0 program of an installation in `root`: it can still open 5.0 when a move to 6.0 did not pass. */
export function program5(root: string) {
  try {
    const b = JSON.parse(fs.readFileSync(path.join(root, 'current.json'), 'utf8')).bundle, bin = path.join(root, 'bundles', b, 'qoopia');
    return fs.existsSync(bin) ? bin : undefined;
  } catch { return undefined; }
}
/** A 5.0 computer that used a server (5.0 `use-server`): its address, if this computer has no 6.0 of its own. */
const server5 = (root: string): string | undefined => { try { return JSON.parse(fs.readFileSync(path.join(root, 'server-workspace.json'), 'utf8')).url; } catch { return undefined; } };

export async function dashboard(p: Paths): Promise<Opened> {
  const far = remote(p);
  if (far) {
    const c = await admin(p, {op: 'device.pair'}).catch(e => ({message: String(e)})) as {code?: string; message?: string};
    return c.code ? {url: `${far.url.replace(/\/+$/, '')}/status?code=${c.code}`} : {error: 'UNREACHABLE', message: 'Your Qoopia server did not answer: ' + (c.message ?? '').slice(0, 200)};
  }
  if (!fs.existsSync(p.db) && !find5(p.root) && server5(p.root)) return {url: server5(p.root)!.replace(/\/+$/, '').replace(/\/dashboard$/, '') + '/status'};
  const s = settingsOf(p);
  if (!fs.existsSync(p.db) || s.installed !== VERSION || s.program !== path.dirname(process.execPath)) {
    const r = await setup({root: p.root});
    if (!r.ok) return {error: 'SETUP', message: r.message ?? 'Qoopia could not be set up.', fallback: program5(p.root)};
  }
  for (let i = 0; i < 60; i++) {
    const c = await admin(p, {op: 'device.pair'}).catch(() => null) as {code?: string} | null;
    if (c?.code) return {url: `http://127.0.0.1:${Number(process.env.QOOPIA_PORT) || 3738}/status?code=${c.code}`};
    await Bun.sleep(500);
  }
  return {error: 'NOT_RUNNING', message: 'The Qoopia service did not start. Its log: ' + (process.platform === 'darwin' ? path.join(p.data, 'ai.qoopia.server.log') : 'journalctl --user -u qoopia')};
}

/** A phone's sign-in: the address a phone reaches with a one-time code — the server's own on a computer that uses
 * another server (the home network), else this computer's public address. */
export async function phone(p: Paths): Promise<Opened> {
  const far = remote(p), own = (() => { try { return JSON.parse(fs.readFileSync(p.tunnel, 'utf8')).url as string; } catch { return null; } })();
  const base = far ? far.url.replace(/\/+$/, '') : own;
  if (!base) return {error: 'NO_ADDRESS', message: 'A phone reaches this Mac through its public address. Turn it on first: Public Address in the Qoopia menu.'};
  const c = await admin(p, {op: 'device.pair'}).catch(e => ({message: String(e)})) as {code?: string; message?: string};
  return c.code ? {url: `${base}/status?code=${c.code}`} : {error: 'UNREACHABLE', message: 'Qoopia did not answer: ' + (c.message ?? '').slice(0, 200)};
}

/** `qoopia open`: the dashboard in the browser. */
export async function openDashboard(p: Paths, browse = true) {
  const r = await dashboard(p);
  if (!('url' in r)) { console.error(r.message); return 1; }
  if (browse) spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [r.url], {stdio: 'ignore', detached: true}).on('error', () => {}).unref();
  console.log(`Qoopia dashboard: ${r.url.replace(/\?code=.*/, '')}${browse ? '' : `\nOne-time sign-in (ten minutes): ${r.url}`}`);
  return 0;
}
