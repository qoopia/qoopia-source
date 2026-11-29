/** Gate 8 (TZ §7): synchronous = FULL; a kill -9 in the middle of writes loses no confirmed write and
 * leaves a clean file; a second server on the same file stops at once. */
import {afterAll, expect, test} from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openDb} from '../../src/core/db.ts';
import {fsck} from '../../src/core/admin.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-dur-')), file = path.join(dir, 'memory.db');
afterAll(() => fs.rmSync(dir, {recursive: true, force: true}));
const WRITER = `
import {openDb} from '${path.resolve(import.meta.dir, '../../src/core/db.ts')}';
import {addAgent} from '${path.resolve(import.meta.dir, '../../src/core/agents.ts')}';
import {remember} from '${path.resolve(import.meta.dir, '../../src/core/notes.ts')}';
const db = openDb(process.argv[2], {create: true});
const a = addAgent(db, {name: 'w'}).agent, who = {agent: a, via: 'cli', auth: 'local', scope: 'write', keyId: null};
for (let i = 0; ; i++) { const r = remember(db, who, {text: 'confirmed write ' + i + ' ' + 'x'.repeat(2000)}); process.stdout.write(r.id + '\\n'); }
`;
test('kill -9 during writes: every confirmed write is there and the file is clean', async () => {
  const script = path.join(dir, 'writer.ts');
  fs.writeFileSync(script, WRITER);
  const child = Bun.spawn(['bun', script, file], {stdout: 'pipe', stderr: 'inherit'});
  const ids: string[] = [], reader = child.stdout.getReader();
  let buf = '';
  while (ids.length < 200) {
    const {value, done} = await reader.read();
    if (done) break;
    buf += new TextDecoder().decode(value);
    const lines = buf.split('\n');
    buf = lines.pop()!;
    ids.push(...lines.filter(Boolean));
  }
  child.kill(9);
  await child.exited;
  const db = openDb(file);
  expect(db.query('PRAGMA synchronous').get()).toEqual({synchronous: 2});
  for (const id of ids) expect(db.query('SELECT 1 AS x FROM note WHERE id = ?').get(id)).toEqual({x: 1});
  expect(fsck(db).ok).toBe(true);
  db.close();
}, 30_000);
test('a second server on the same file stops at once', () => {
  const first = openDb(file);
  expect(() => openDb(file)).toThrow();
  first.close();
});
