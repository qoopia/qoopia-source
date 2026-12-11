/** The installed package (plan §6А): `qoopia setup` moves a 5.0 installation (or starts a new one), the
 * service runs `qoopia serve`, one daily job takes the snapshot, checks for updates and — only with the
 * owner's consent — sends the usage aggregate. Background tasks: the server and the daily job. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createPublicKey, verify} from 'node:crypto';
import {VERSION} from '../core/version.ts';
import {install} from './hook.ts';

declare const QOOPIA_PINNED_KEY: string | undefined;
const pinned = () => (typeof QOOPIA_PINNED_KEY === 'string' ? QOOPIA_PINNED_KEY : process.env.QOOPIA_PUBLISHER_KEY ?? '');
export const FEED = 'https://qoopia.ai/release/6.json';
const mac = process.platform === 'darwin', home = os.homedir();
export function paths(rootGiven?: string) {
  const root = rootGiven ?? (mac ? path.join(home, 'Library/Application Support/Qoopia') : path.join(process.env.XDG_DATA_HOME ?? path.join(home, '.local/share'), 'qoopia'));
  const data = path.join(root, '6');
  return {root, data, db: path.join(data, 'memory.db'), app: path.join(root, 'app'), settings: path.join(data, 'settings.json'), socket: path.join(data, 'qoopia.sock'),
    remote: path.join(data, 'remote.json'), tunnel: path.join(data, 'tunnel.json'), tunnelToken: path.join(data, 'tunnel.token')};
}
type Paths = ReturnType<typeof paths>;
/** The public address, when `qoopia tunnel on` gave one: OAuth metadata must name it, not the local listener. */
const tunnelOf = (p: Paths): {url: string; bin: string} | null => { try { return JSON.parse(fs.readFileSync(p.tunnel, 'utf8')); } catch { return null; } };
const env = (p: Paths, app: string) => ({QOOPIA_DATA_DIR: p.data, QOOPIA_MODELS: path.join(app, 'models'), QOOPIA_SOCKET: p.socket,
  ...(tunnelOf(p) ? {QOOPIA_PUBLIC_URL: tunnelOf(p)!.url} : {})});
const run = (cmd: string[], extra: Record<string, string> = {}) => {
  try { return Bun.spawnSync(cmd, {env: {...process.env, ...extra}, stdout: 'pipe', stderr: 'pipe'}); }
  catch (e) { return {exitCode: 127, stdout: Buffer.from(''), stderr: Buffer.from(String(e))}; }
};
/** This program as a command: the compiled binary, or bun with the entry file in development. */
export const self = () => (/^bun(\.exe)?$/.test(path.basename(process.execPath)) ? [process.execPath, path.join(import.meta.dir, '../main.ts')] : [process.execPath]);
const json = (r: {stdout: Buffer | Uint8Array; stderr: Buffer | Uint8Array}) => { try { return JSON.parse(Buffer.from(r.stdout).toString()); } catch { return {error: Buffer.from(r.stderr).toString().slice(0, 300)}; } };
/** An owner operation on the running server through its socket. */
/** On a machine without the server (the owner's other computer), `remote.json` — {url, key} — names the server's
 * private address and an owner key: the same operations go there, never through the public address. */
export const remote = (p: Paths): {url: string; key: string} | null => { try { return JSON.parse(fs.readFileSync(p.remote, 'utf8')); } catch { return null; } };
export async function admin(p: Paths, body: object) {
  const r = remote(p), init = {method: 'POST', body: JSON.stringify(body), headers: {'content-type': 'application/json'}};
  const res = r ? await fetch(r.url.replace(/\/+$/, '') + '/v1/admin', {...init, headers: {...init.headers, authorization: 'Bearer ' + r.key}, signal: AbortSignal.timeout(15_000)})
    : await fetch('http://qoopia/v1/admin', {unix: p.socket, ...init} as RequestInit);
  return res.json();
}
export const settingsOf = (p: Paths): Record<string, unknown> => { try { return JSON.parse(fs.readFileSync(p.settings, 'utf8')); } catch { return {}; } };
const saveSettings = (p: Paths, s: Record<string, unknown>) => fs.writeFileSync(p.settings, JSON.stringify(s, null, 1), {mode: 0o600});

/** The 5.0 memory file of an installation in `root`, if there is one. */
export function find5(root: string) {
  try {
    const gen = JSON.parse(fs.readFileSync(path.join(root, 'current.json'), 'utf8')).generation;
    const file = path.join(root, 'generations', gen, 'data', 'qoopia.db');
    return fs.existsSync(file) ? file : null;
  } catch { return null; }
}
/** Puts this program where the service runs it. From Qoopia.app the service runs the signed program inside the app
 * (an app update brings the next one); a download is copied next to the data. Two versions stay: this and the previous. */
function placeApp(p: Paths) {
  const from = path.dirname(process.execPath), inApp = /\.app\/Contents\/Resources\//.test(from + '/');
  if (inApp && /\/AppTranslocation\/|^\/Volumes\//.test(from)) throw new Error('Move Qoopia to the Applications folder first, then open it from there.');
  const to = inApp ? from : path.join(p.app, VERSION);
  if (!inApp && path.resolve(from) !== path.resolve(to)) {
    fs.mkdirSync(to, {recursive: true, mode: 0o700});
    fs.copyFileSync(process.execPath, path.join(to, 'qoopia'));
    fs.chmodSync(path.join(to, 'qoopia'), 0o755);
    if (fs.existsSync(path.join(from, 'models'))) fs.cpSync(path.join(from, 'models'), path.join(to, 'models'), {recursive: true});
  }
  return relink(p, inApp ? to : VERSION);
}
/** Points `current` at a version (a folder name, or the program inside Qoopia.app) and keeps only it and the previous one. */
function relink(p: Paths, target: string) {
  fs.mkdirSync(p.app, {recursive: true, mode: 0o700});
  const current = path.join(p.app, 'current'), before = (() => { try { return fs.readlinkSync(current); } catch { return ''; } })();
  fs.rmSync(current, {force: true});
  fs.symlinkSync(target, current);
  for (const d of fs.readdirSync(p.app)) if (/^\d+\.\d+\.\d+$/.test(d) && d !== target && d !== before) fs.rmSync(path.join(p.app, d), {recursive: true, force: true});
  return current;
}

export function service(p: Paths, action: 'install' | 'uninstall', app = path.join(p.app, 'current')) {
  const bin = path.join(app, 'qoopia'), vars = env(p, app), t = tunnelOf(p);
  if (mac) {
    const dir = path.join(home, 'Library/LaunchAgents'), uid = String(process.getuid?.() ?? 501);
    const plist = (label: string, args: string[], extra: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array>${args.map(a => `<string>${a}</string>`).join('')}</array>
<key>EnvironmentVariables</key><dict>${Object.entries(vars).map(([k, v]) => `<key>${k}</key><string>${v}</string>`).join('')}</dict>${extra}
<key>StandardErrorPath</key><string>${path.join(p.data, label + '.log')}</string></dict></plist>\n`;
    const jobs: [string, string[], string][] = [['ai.qoopia.server', [bin, 'serve'], '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>'],
      ['ai.qoopia.daily', [bin, 'daily'], '<key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>30</integer></dict>'],
      ['ai.qoopia.tunnel', [t?.bin ?? '', 'tunnel', '--no-autoupdate', 'run', '--token-file', p.tunnelToken], '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>']];
    for (const [label, args, extra] of jobs) {
      const file = path.join(dir, label + '.plist');
      run(['launchctl', 'bootout', `gui/${uid}/${label}`]);
      if (action === 'uninstall' || (label === 'ai.qoopia.tunnel' && !t)) { fs.rmSync(file, {force: true}); continue; }
      fs.mkdirSync(dir, {recursive: true});
      fs.writeFileSync(file, plist(label, args, extra));
      run(['launchctl', 'bootstrap', `gui/${uid}`, file]);
    }
    return {launchd: jobs.map(j => j[0]).filter(l => t || l !== 'ai.qoopia.tunnel'), action};
  }
  const dir = path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'systemd/user');
  const units: Record<string, string> = {
    'qoopia.service': `[Unit]\nDescription=Qoopia memory server\n[Service]\nExecStart=${bin} serve\n${Object.entries(vars).map(([k, v]) => `Environment=${k}=${v}`).join('\n')}\nRestart=on-failure\nMemoryMax=1500M\n[Install]\nWantedBy=default.target\n`,
    'qoopia-daily.service': `[Unit]\nDescription=Qoopia daily snapshot and update check\n[Service]\nType=oneshot\nExecStart=${bin} daily\n${Object.entries(vars).map(([k, v]) => `Environment=${k}=${v}`).join('\n')}\n`,
    'qoopia-daily.timer': `[Unit]\nDescription=Qoopia daily job\n[Timer]\nOnCalendar=*-*-* 03:30\nRandomizedDelaySec=1h\nPersistent=true\n[Install]\nWantedBy=timers.target\n`,
    ...(t ? {'qoopia-tunnel.service': `[Unit]\nDescription=Qoopia public address (Cloudflare Tunnel)\nAfter=network-online.target\n[Service]\nExecStart=${t.bin} tunnel --no-autoupdate run --token-file ${p.tunnelToken}\nRestart=always\nRestartSec=5\nMemoryMax=200M\n[Install]\nWantedBy=default.target\n`} : {}),
  };
  if (action === 'uninstall' || !t) {
    run(['systemctl', '--user', 'disable', '--now', 'qoopia-tunnel.service']);
    fs.rmSync(path.join(dir, 'qoopia-tunnel.service'), {force: true});
  }
  if (action === 'uninstall') {
    run(['systemctl', '--user', 'disable', '--now', 'qoopia.service', 'qoopia-daily.timer']);
    for (const f of Object.keys(units)) fs.rmSync(path.join(dir, f), {force: true});
  } else {
    fs.mkdirSync(dir, {recursive: true});
    for (const [f, text] of Object.entries(units)) fs.writeFileSync(path.join(dir, f), text);
    run(['systemctl', '--user', 'daemon-reload']);
    run(['systemctl', '--user', 'enable', ...Object.keys(units).filter(f => f !== 'qoopia-daily.service')]);
    run(['systemctl', '--user', 'restart', 'qoopia.service', ...(t ? ['qoopia-tunnel.service'] : [])]);
    run(['systemctl', '--user', 'start', 'qoopia-daily.timer']);
  }
  return {systemd: Object.keys(units), action};
}

/** A 5.0 server of this installation that still answers; its file must not change while it moves. */
async function running5(root: string) {
  try {
    const port = JSON.parse(fs.readFileSync(path.join(root, 'current.json'), 'utf8')).port;
    return (await fetch(`http://127.0.0.1:${port}/health`, {signal: AbortSignal.timeout(1500)})).status > 0;
  } catch { return false; }
}
/** Claude Code and Codex connected to the local 5.0 keep their memory: their hooks and MCP move to this server, same keys. */
function adoptClients(p: Paths) {
  const dir = path.join(p.root, 'memory-clients'), moved: string[] = [];
  for (const rt of ['claude_code', 'codex'] as const) {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(dir, rt, 'connection.json'), 'utf8'));
      if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(c.url ?? '') || !c.key) continue;
      install({runtime: rt, url: `http://127.0.0.1:${Number(process.env.QOOPIA_PORT) || 3738}`, key: c.key, profile: c.native_root, binary: path.join(p.app, 'current', 'qoopia')});
      moved.push(rt);
    } catch { /* not connected, or the client is gone */ }
  }
  return moved;
}

/** First run of 6.0: a 5.0 installation moves (its file stays frozen beside); a failed move leaves 5.0 as it was.
 * Run again (an update of the app), it puts the new program in place and restarts the service. */
export async function setup(o: {root?: string; noService?: boolean} = {}) {
  const p = paths(o.root);
  fs.mkdirSync(p.data, {recursive: true, mode: 0o700});
  let moved: unknown = null, key: string | null = null, clients: string[] = [];
  if (!fs.existsSync(p.db)) {
    const old = find5(p.root);
    if (old) {
      if (await running5(p.root)) {
        if (!mac) run(['systemctl', '--user', 'stop', 'qoopia.service']);
        if (await running5(p.root)) return {ok: false, message: 'Qoopia 5.0 is still running. Quit it (the Q in the menu bar, Quit Qoopia), then open Qoopia again; nothing was changed.'};
      }
      const report = json(run([...self(), 'migrate5', old, p.db, '--export', path.join(p.data, 'export-5')]));
      fs.writeFileSync(path.join(p.data, 'moved-from-5.json'), JSON.stringify(report, null, 1), {mode: 0o600});
      if (!report.ok) return {ok: false, message: 'The move from 5.0 did not pass its checks; Qoopia 5.0 and its data are unchanged. Report: ' + path.join(p.data, 'moved-from-5.json')};
      saveSettings(p, {...settingsOf(p), frozen5: old, moved_at: Date.now()});
      moved = {notes: report.counts?.notes, mail: report.counts?.mail, seconds: report.seconds};
    } else {
      const r = json(run([...self(), 'agent', 'add', os.userInfo().username || 'owner', '--role', 'owner'], {QOOPIA_DATA_DIR: p.data, QOOPIA_SOCKET: p.socket}));
      if (!r.key) return {ok: false, message: 'could not create the owner: ' + JSON.stringify(r).slice(0, 200)};
      key = r.key;
      fs.writeFileSync(path.join(p.data, 'owner.key'), key + '\n', {mode: 0o600});
    }
  }
  let app: string;
  try { app = placeApp(p); } catch (e) { return {ok: false, message: (e as Error).message}; }
  if (moved) clients = adoptClients(p);
  const svc = o.noService ? null : service(p, 'install', app);
  saveSettings(p, {...settingsOf(p), installed: VERSION, program: path.dirname(process.execPath)});
  return {ok: true, version: VERSION, data: p.data, moved, ...(clients.length ? {clients_moved: clients} : {}), service: svc,
    connect: 'MCP address: http://127.0.0.1:3738/mcp. Add an agent: qoopia agent add <name>. Connect Claude Code or Codex on this computer: qoopia hook install --runtime claude_code --url http://127.0.0.1:3738 --key <agent key>. For ChatGPT and claude.ai: qoopia tunnel on (a public address, no account).',
    ...(key ? {owner_key_file: path.join(p.data, 'owner.key')} : {})};
}

/** A release: the newest version and per target a download with two publisher Ed25519 signatures — `signature` of
 * the archive bytes (what 6.0.0 checks) and `entry_signature` of the whole entry, `releaseMessage` (6.0.1 and later
 * require it): without it the version was unsigned, so an old signed build could come back as "new" and the version
 * became a path. */
type Feed = {version: string; targets: Record<string, {url: string; sha256: string; signature: string; entry_signature?: string}>};
/** The exact bytes the publisher signs for one feed entry (scripts/build-package.ts writes the signature). */
export const releaseMessage = (version: string, target: string, sha256: string) => `qoopia-release/6\nversion ${version}\ntarget ${target}\nsha256 ${sha256}\n`;
const VERSION_FORM = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const newer = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };
const signed = (message: Uint8Array, signature: unknown) => {
  try { return !!pinned() && typeof signature === 'string' && verify(null, message, createPublicKey(pinned()), Buffer.from(signature, 'base64')); } catch { return false; }
};
export async function update(p: Paths, apply: boolean) {
  if (/\.app\/Contents\//.test(process.execPath)) return {current: VERSION, update: 'Qoopia for Mac updates itself: Check for Updates in its menu.'};
  const feed = await (await fetch(String(settingsOf(p).feed ?? FEED), {signal: AbortSignal.timeout(20_000)})).json() as Feed, target = `${process.platform}-${process.arch}`;
  if (typeof feed?.version !== 'string' || !VERSION_FORM.test(feed.version)) throw new Error('the release feed names no valid version');
  if (!newer(feed.version, VERSION)) return {current: VERSION, latest: feed.version, update: false};
  const t = feed.targets?.[target];
  if (!t || !apply) return {current: VERSION, latest: feed.version, update: !!t};
  if (typeof t.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(t.sha256)) throw new Error('the release entry has no valid sha256');
  if (!signed(Buffer.from(releaseMessage(feed.version, target, t.sha256)), t.entry_signature)) throw new Error('the release entry is not signed by the publisher');
  const dir = path.join(p.app, feed.version), tmp = dir + '.tmp';
  if (path.dirname(path.resolve(dir)) !== path.resolve(p.app)) throw new Error('the release version is not a folder name');
  const bytes = new Uint8Array(await (await fetch(t.url, {signal: AbortSignal.timeout(600_000)})).arrayBuffer());
  if (new Bun.CryptoHasher('sha256').update(bytes).digest('hex') !== t.sha256) throw new Error('the download does not match the release');
  if (!signed(bytes, t.signature)) throw new Error('the download is not signed by the publisher');
  fs.rmSync(tmp, {recursive: true, force: true});
  fs.mkdirSync(tmp, {recursive: true});
  fs.writeFileSync(tmp + '.tar.gz', bytes);
  if (run(['tar', '-xzf', tmp + '.tar.gz', '-C', tmp, '--strip-components=1']).exitCode !== 0) throw new Error('could not unpack the update');
  fs.rmSync(tmp + '.tar.gz');
  fs.rmSync(dir, {recursive: true, force: true});
  fs.renameSync(tmp, dir);
  relink(p, feed.version);
  saveSettings(p, {...settingsOf(p), installed: feed.version, program: dir});
  if (mac) run(['launchctl', 'kickstart', '-k', `gui/${process.getuid?.() ?? 501}/ai.qoopia.server`]);
  else run(['systemctl', '--user', 'restart', 'qoopia.service']);
  return {current: feed.version, previous: VERSION, updated: true};
}
/** Exactly what leaves this computer with consent: the version and calls per operation and old name, with error codes. */
export async function usageAggregate(op: (b: object) => Promise<any>) {
  const u = await op({op: 'usage', days: 7});
  return {version: VERSION, platform: `${process.platform}-${process.arch}`, days: 7, ops: (u.ops ?? []).map((r: any) => ({op: r.op, alias: r.alias ?? undefined, calls: r.calls, failed: r.failed}))};
}
/** The daily job: snapshot, update check (and update), and the aggregate when the owner agreed. */
export async function daily(p: Paths, op: (b: object) => Promise<any>) {
  const out: Record<string, unknown> = {snapshot: await op({op: 'snapshot', dir: path.join(p.data, 'snapshots'), keep: 7})};
  try { out.update = await update(p, settingsOf(p).auto_update !== false); } catch (e) { out.update = {error: String(e).slice(0, 200)}; }
  if (settingsOf(p).share_usage === true) {
    try { await fetch('https://qoopia.ai/usage', {method: 'POST', body: JSON.stringify(await usageAggregate(op)), signal: AbortSignal.timeout(20_000)}); out.usage = 'sent'; }
    catch { out.usage = 'not sent'; }
  }
  return out;
}
export const consent = (p: Paths, on: boolean) => { saveSettings(p, {...settingsOf(p), share_usage: on}); return {share_usage: on}; };
