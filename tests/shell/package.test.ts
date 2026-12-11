/** The package: setup moves a 5.0 installation and leaves its file as it was; a fresh setup creates the
 * owner; an update installs only a download signed by the publisher. */
import {afterAll, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {generateKeyPairSync, sign} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {paths, releaseMessage, setup, update} from '../../src/shell/package.ts';
import {VERSION} from '../../src/core/version.ts';
import {dashboard} from '../../src/shell/dashboard.ts';
import {fileHash} from '../../src/migrate/migrate5.ts';
import {fixture5} from '../migrate/fixture5.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-pkg-'));
afterAll(() => fs.rmSync(dir, {recursive: true, force: true}));

test('setup moves a 5.0 installation and keeps its file frozen', async () => {
  const root = path.join(dir, 'with5'), old = path.join(root, 'generations/g1/data/qoopia.db');
  fs.mkdirSync(path.dirname(old), {recursive: true});
  fixture5(old, 57);
  fs.writeFileSync(path.join(root, 'current.json'), JSON.stringify({generation: 'g1'}));
  const claude = path.join(dir, 'claude-profile'), clients = path.join(root, 'memory-clients');
  fs.mkdirSync(path.join(clients, 'claude_code'), {recursive: true});
  fs.mkdirSync(path.join(clients, 'codex'), {recursive: true});
  fs.writeFileSync(path.join(clients, 'claude_code/connection.json'), JSON.stringify({url: 'http://127.0.0.1:49123', key: 'q_synthetic', runtime: 'claude_code', native_root: claude}));
  fs.writeFileSync(path.join(clients, 'codex/connection.json'), JSON.stringify({url: 'https://gateway.example', key: 'q_far', runtime: 'codex', native_root: path.join(dir, 'codex-profile')}));
  const before = await fileHash(old);
  const r = await setup({root, noService: true}) as any;
  expect(r.ok).toBe(true);
  expect(r.moved.notes[1]).toBeGreaterThan(10);
  expect(await fileHash(old)).toBe(before);
  const p = paths(root), db = new Database(p.db, {readonly: true});
  expect((db.query("SELECT count(*) AS c FROM agent WHERE role = 'owner'").get() as {c: number}).c).toBeGreaterThan(0);
  db.close();
  expect(fs.readlinkSync(path.join(p.app, 'current'))).toBe(VERSION);
  expect(JSON.parse(fs.readFileSync(p.settings, 'utf8'))).toMatchObject({frozen5: old, installed: VERSION});
  // Claude Code of the local 5.0 keeps its memory: hooks and MCP on this server, the same key; a far client stays as it was.
  expect(r.clients_moved).toEqual(['claude_code']);
  expect(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8')).toContain(`'${path.join(p.app, 'current', 'qoopia')}' hook run`);
  expect(JSON.parse(fs.readFileSync(path.join(claude, '.claude.json'), 'utf8')).mcpServers.qoopia).toMatchObject({url: 'http://127.0.0.1:3738/mcp', headers: {Authorization: 'Bearer q_synthetic'}});
  expect(fs.existsSync(path.join(dir, 'codex-profile'))).toBe(false);
  // Run again (an app update): the data stays, the program is put in place again, only two versions are kept.
  for (const v of ['5.9.8', '5.9.9']) fs.mkdirSync(path.join(p.app, v));
  expect(await setup({root, noService: true})).toMatchObject({ok: true, moved: null});
  expect(fs.readdirSync(p.app).sort()).toEqual([VERSION, 'current']);
}, 60_000);

test('a Mac that used a 5.0 server opens that server\'s dashboard, with nothing set up here', async () => {
  const root = path.join(dir, 'far5');
  fs.mkdirSync(root, {recursive: true});
  fs.writeFileSync(path.join(root, 'server-workspace.json'), JSON.stringify({format: 'qoopia-server-workspace/1', url: 'https://memory.example/dashboard'}));
  expect(await dashboard(paths(root))).toEqual({url: 'https://memory.example/status'});
  expect(fs.existsSync(paths(root).db)).toBe(false);
});

test('a fresh setup creates the owner and keeps the key private', async () => {
  const root = path.join(dir, 'fresh'), r = await setup({root, noService: true}) as any;
  expect(r.ok).toBe(true);
  const key = fs.readFileSync(r.owner_key_file, 'utf8').trim();
  expect(key).toStartWith('q_');
  expect(fs.statSync(r.owner_key_file).mode & 0o777).toBe(0o600);
}, 60_000);

const [major, minor, patch] = VERSION.split('.').map(Number), NEXT = `${major}.${minor}.${patch! + 1}`, LATER = `${major}.${minor}.${patch! + 2}`;
/** A publisher key, a signed archive of version `v` and a feed server whose answer the test sets. */
function release(name: string, v = NEXT) {
  const keys = generateKeyPairSync('ed25519'), stage = path.join(dir, name, 'stage', `qoopia-${v}`), target = `${process.platform}-${process.arch}`;
  fs.mkdirSync(stage, {recursive: true});
  fs.writeFileSync(path.join(stage, 'qoopia'), `#!/bin/sh\necho ${v}\n`);
  const archive = path.join(dir, name, 'b.tar.gz');
  Bun.spawnSync(['tar', '-czf', archive, '-C', path.dirname(stage), `qoopia-${v}`]);
  const bytes = fs.readFileSync(archive), sha256 = new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
  const sig = (m: Uint8Array | string) => sign(null, Buffer.from(m), keys.privateKey).toString('base64');
  const entry = (version = v, t = target) => ({url: '', sha256, signature: sig(bytes), entry_signature: sig(releaseMessage(version, t, sha256))});
  const s = {feed: {} as unknown, sig, entry, target, sha256, bytes, url: ''};
  const srv = Bun.serve({port: 0, fetch: r => (new URL(r.url).pathname === '/feed' ? Response.json(s.feed) : new Response(bytes))});
  s.url = `http://127.0.0.1:${srv.port}/b`;
  const root = path.join(dir, name, 'root'), p = paths(root);
  fs.mkdirSync(p.data, {recursive: true});
  fs.mkdirSync(p.app, {recursive: true});
  fs.writeFileSync(p.db, 'synthetic memory');
  fs.writeFileSync(p.settings, JSON.stringify({feed: `http://127.0.0.1:${srv.port}/feed`}));
  process.env.QOOPIA_PUBLISHER_KEY = keys.publicKey.export({type: 'spki', format: 'pem'}).toString();
  return {...s, p, set: (version: string, targets: Record<string, object>) => { s.feed = {version, targets: Object.fromEntries(Object.entries(targets).map(([k, e]) => [k, {...e, url: s.url}]))}; },
    stop: () => { srv.stop(true); delete process.env.QOOPIA_PUBLISHER_KEY; }};
}

test('an update installs only the publisher-signed download', async () => {
  const r = release('upd');
  try {
    r.set(NEXT, {[r.target]: r.entry()});
    expect(await update(r.p, false)).toMatchObject({latest: NEXT, update: true});
    r.set(NEXT, {[r.target]: {...r.entry(), signature: r.sig('other')}});
    await expect(update(r.p, true)).rejects.toThrow(/not signed/);
    r.set(NEXT, {[r.target]: r.entry()});
    expect(await update(r.p, true)).toMatchObject({updated: true, current: NEXT});
    expect(fs.readFileSync(path.join(r.p.app, NEXT, 'qoopia'), 'utf8')).toContain(NEXT);
    r.set('5.0.25', {});
    expect(await update(r.p, true)).toMatchObject({update: false});
  } finally { r.stop(); }
});

test('a forged feed: the version is no path, an old signed build is no "new" one, a 6.0.0-style entry is refused', async () => {
  const r = release('forged', NEXT), memory = r.p.db;
  try {
    // 1. The version as a path out of app/ into the data folder (`<root>/6` holds memory.db): refused before any file is touched.
    for (const version of [`${LATER}/../../6`, '../6', `${LATER}/x`, `${LATER}-rc`, ' ' + LATER, '07.0.0', '1e3.0.0']) {
      r.set(version, {[r.target]: r.entry(version)});
      await expect(update(r.p, true)).rejects.toThrow(/valid version/);
      expect(fs.readFileSync(memory, 'utf8')).toBe('synthetic memory');
    }
    // 2. A genuine signed archive of NEXT relabelled as LATER: its archive signature and sha256 are right, the entry is not.
    r.set(LATER, {[r.target]: r.entry(NEXT)});
    await expect(update(r.p, true)).rejects.toThrow(/entry is not signed/);
    // 3. The 6.0.0 feed format, without the whole-entry signature: 6.0.0 accepts it, this version does not.
    r.set(LATER, {[r.target]: {...r.entry(LATER), entry_signature: undefined}});
    await expect(update(r.p, true)).rejects.toThrow(/entry is not signed/);
    // 4. An entry signed for another target.
    r.set(LATER, {[r.target]: r.entry(LATER, 'darwin-arm64')});
    await expect(update(r.p, true)).rejects.toThrow(/entry is not signed/);
    // 5. Not newer than this version (a downgrade or the same): nothing to do.
    for (const version of ['6.0.0', VERSION]) { r.set(version, {[r.target]: r.entry(version)}); expect(await update(r.p, true)).toMatchObject({update: false}); }
    expect(fs.readdirSync(r.p.app)).toEqual([]);
    expect(fs.readFileSync(memory, 'utf8')).toBe('synthetic memory');
  } finally { r.stop(); }
});
