/** The package: setup moves a 5.0 installation and leaves its file as it was; a fresh setup creates the
 * owner; an update installs only a download signed by the publisher. */
import {afterAll, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import {generateKeyPairSync, sign} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {paths, setup, update} from '../../src/shell/package.ts';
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
  expect(fs.readlinkSync(path.join(p.app, 'current'))).toBe('6.0.0');
  expect(JSON.parse(fs.readFileSync(p.settings, 'utf8'))).toMatchObject({frozen5: old, installed: '6.0.0'});
  // Claude Code of the local 5.0 keeps its memory: hooks and MCP on this server, the same key; a far client stays as it was.
  expect(r.clients_moved).toEqual(['claude_code']);
  expect(fs.readFileSync(path.join(claude, 'settings.json'), 'utf8')).toContain(`'${path.join(p.app, 'current', 'qoopia')}' hook run`);
  expect(JSON.parse(fs.readFileSync(path.join(claude, '.claude.json'), 'utf8')).mcpServers.qoopia).toMatchObject({url: 'http://127.0.0.1:3738/mcp', headers: {Authorization: 'Bearer q_synthetic'}});
  expect(fs.existsSync(path.join(dir, 'codex-profile'))).toBe(false);
  // Run again (an app update): the data stays, the program is put in place again, only two versions are kept.
  for (const v of ['5.9.8', '5.9.9']) fs.mkdirSync(path.join(p.app, v));
  expect(await setup({root, noService: true})).toMatchObject({ok: true, moved: null});
  expect(fs.readdirSync(p.app).sort()).toEqual(['6.0.0', 'current']);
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

test('an update installs only the publisher-signed download', async () => {
  const root = path.join(dir, 'upd'), p = paths(root);
  fs.mkdirSync(p.data, {recursive: true});
  fs.mkdirSync(p.app, {recursive: true});
  const keys = generateKeyPairSync('ed25519'), stage = path.join(dir, 'stage/qoopia-6.0.1');
  fs.mkdirSync(stage, {recursive: true});
  fs.writeFileSync(path.join(stage, 'qoopia'), '#!/bin/sh\necho 6.0.1\n');
  Bun.spawnSync(['tar', '-czf', path.join(dir, 'b.tar.gz'), '-C', path.join(dir, 'stage'), 'qoopia-6.0.1']);
  const bytes = fs.readFileSync(path.join(dir, 'b.tar.gz')), target = `${process.platform}-${process.arch}`;
  const good = {url: '', sha256: new Bun.CryptoHasher('sha256').update(bytes).digest('hex'), signature: sign(null, bytes, keys.privateKey).toString('base64')};
  let release = {version: '6.0.1', targets: {[target]: good}};
  const srv = Bun.serve({port: 0, fetch: r => (new URL(r.url).pathname === '/feed' ? Response.json(release) : new Response(bytes))});
  good.url = `http://127.0.0.1:${srv.port}/b`;
  fs.writeFileSync(p.settings, JSON.stringify({feed: `http://127.0.0.1:${srv.port}/feed`}));
  process.env.QOOPIA_PUBLISHER_KEY = keys.publicKey.export({type: 'spki', format: 'pem'}).toString();
  try {
    expect(await update(p, false)).toMatchObject({latest: '6.0.1', update: true});
    release = {version: '6.0.1', targets: {[target]: {...good, signature: sign(null, Buffer.from('other'), keys.privateKey).toString('base64')}}};
    expect(update(p, true)).rejects.toThrow(/not signed/);
    release = {version: '6.0.1', targets: {[target]: good}};
    expect(await update(p, true)).toMatchObject({updated: true, current: '6.0.1'});
    expect(fs.readFileSync(path.join(p.app, '6.0.1/qoopia'), 'utf8')).toContain('6.0.1');
    release = {version: '5.0.25', targets: {}};
    expect(await update(p, true)).toMatchObject({update: false});
  } finally { srv.stop(true); delete process.env.QOOPIA_PUBLISHER_KEY; }
});
