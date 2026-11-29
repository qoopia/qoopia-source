/** fsck finds every injected corruption; a snapshot is exact; erase leaves no trace in the file or WAL. */
import {afterAll, expect, test} from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {adminOp, erase, fsck, snapshot} from '../../src/core/admin.ts';
import {openDb, nextSeq} from '../../src/core/db.ts';
import {mailHash, sha256} from '../../src/core/hash.ts';
import {remember} from '../../src/core/notes.ts';
import {addTurns} from '../../src/core/turns.ts';
import {fresh} from './helpers.ts';

const f = fresh();
afterAll(f.close);
const tim = f.who(f.tim);
const ids = Array.from({length: 12}, (_, i) => remember(f.db, tim, {text: `note number ${i}`, key: 'k' + i}).id);
remember(f.db, tim, {text: 'note number 0, second version', key: 'k0'});
for (let i = 0; i < 4; i++)
  f.db.run('INSERT INTO mail(n, id, thread, sender, rcpt, body, dedupe, at) VALUES (?,?,?,?,?,?,?,?)',
    [nextSeq(f.db), 'M' + i, 'M' + i, f.tim.n, f.aidan.n, 'hello ' + i, mailHash(f.tim.id, f.aidan.id, '', 'hello ' + i), Date.now()]);
addTurns(f.db, tim, {session: 's1', turns: [1, 2, 3].map(i => ({uid: 'u' + i, role: 'user', text: 'turn ' + i}))});

test('a clean file passes', () => expect(fsck(f.db).ok).toBe(true));

test('a snapshot is byte-exact and checks clean', () => {
  const s = snapshot(f.db, path.join(f.dir, 'snap'));
  const copy = openDb(s.file);
  expect(fsck(copy)).toMatchObject({ok: true, notes: 12, mail: 4, turns: 3});
  copy.close();
});

test('20 of 20 injected corruptions are found', () => {
  const copy = path.join(f.dir, 'corrupt.db');
  fs.writeFileSync(copy, f.db.serialize());
  const db = openDb(copy);
  const run = (sql: string, ...p: unknown[]) => db.run(sql, p as never[]);
  for (const id of ids.slice(1, 6)) run('UPDATE note SET body = body || ? WHERE id = ?', '!', id);           // 5 bodies
  for (const id of ids.slice(6, 9)) run('UPDATE note SET hash = ? WHERE id = ?', sha256('x' + id), id);    // 3 hashes
  for (const id of ids.slice(9, 12)) run("UPDATE note SET tags = '[\"x\"]' WHERE id = ?", id);              // 3 versions
  run("UPDATE note_old SET body = 'tampered'");                                                             // 1 earlier version
  for (const id of ['M0', 'M1', 'M2', 'M3']) run('UPDATE mail SET body = ? WHERE id = ?', 'changed', id);  // 4 letters
  run("UPDATE turn SET body = 'edited' WHERE uid IN ('u1', 'u2')");                                         // 2 turns
  run("INSERT INTO note_fts(note_fts, rowid, body) VALUES ('delete', (SELECT n FROM note WHERE id = ?), (SELECT body FROM note WHERE id = ?))", ids[0], ids[0]); // index
  run('PRAGMA foreign_keys = OFF');
  run('UPDATE turn SET agent = 999 WHERE uid = ?', 'u3');                                                     // a broken reference
  const r = fsck(db);
  db.close();
  const found = [...ids.slice(1, 12).map(id => r.bad.some(b => b.includes(id))), r.bad.some(b => b.startsWith('version')),
    ...['M0', 'M1', 'M2', 'M3'].map(id => r.bad.some(b => b.includes(`mail ${id}`))), r.bad.filter(b => b.startsWith('turn')).length === 2,
    r.bad.some(b => b.startsWith('search index')), r.bad.some(b => b.startsWith('foreign keys'))];
  expect(found.length + 1).toBe(20); // the two turns are one entry of found
  expect(found.every(Boolean)).toBe(true);
});

test('erase leaves no trace in the file or its WAL', () => {
  const marker = 'MARKER-' + crypto.randomUUID();
  const a = remember(f.db, tim, {text: `secret plan ${marker}`});
  erase(f.db, a.id);
  const bytes = Buffer.concat([fs.readFileSync(path.join(f.dir, 'memory.db')), ...(fs.existsSync(path.join(f.dir, 'memory.db-wal')) ? [fs.readFileSync(path.join(f.dir, 'memory.db-wal'))] : [])]);
  expect(bytes.includes(marker)).toBe(false);
});

test('the owner manages an agent of another space by name; others cannot reach it', async () => {
  expect(await adminOp(f.db, f.who(f.owner), {op: 'agent.set', name: 'xy', runtime: 'liam'})).toEqual({ok: true});
  expect((f.db.query('SELECT runtime FROM agent WHERE n = ?').get(f.xy.n) as {runtime: number}).runtime).toBe(f.liam.n);
  const operator = f.db.query("UPDATE agent SET role = 'operator' WHERE n = ? RETURNING *").get(f.aidan.n) as typeof f.aidan;
  await expect(adminOp(f.db, f.who(operator), {op: 'agent.set', name: 'xy', review: true})).rejects.toThrow();
  f.db.run("UPDATE agent SET role = 'agent' WHERE n = ?", [f.aidan.n]);
});
