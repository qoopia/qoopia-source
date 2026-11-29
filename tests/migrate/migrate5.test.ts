/** Gate 4 (TZ §7): the move is accepted on every kind of 5.0 file, and after a kill -9 or a full disk
 * the 5.0 file is untouched and no memory.db appears. */
import {afterAll, beforeAll, describe, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileHash, migrate5} from '../../src/migrate/migrate5.ts';
import {fixture5} from './fixture5.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-m5-'));
afterAll(() => fs.rmSync(dir, {recursive: true, force: true}));
const run = async (schema: 56 | 57, o: {empty?: boolean; bulk?: number} = {}) => {
  const src = path.join(dir, `old-${schema}-${Math.random().toString(36).slice(2)}.db`), dest = src.replace('old-', 'new-');
  fixture5(src, schema, o);
  const before = await fileHash(src);
  const report = await migrate5(src, dest, {exportDir: dest + '.export'});
  return {src, dest, before, report, db: () => new Database(dest, {readonly: true})};
};

describe('migrate5 on a 5.0.26 file', () => {
  let r: Awaited<ReturnType<typeof run>>, db: Database, gone: Record<string, string>;
  const one = (sql: string, ...p: unknown[]) => db.query(sql).get(...(p as [])) as any;
  beforeAll(async () => {
    r = await run(57);
    db = r.db();
    gone = JSON.parse(one("SELECT v FROM meta WHERE k = 'gone'").v);
  });
  test('acceptance is green and repeatable; the old file is untouched', async () => {
    expect(r.report.ok).toBe(true);
    expect(r.report.mismatches).toEqual([]);
    expect(r.report.unresolved).toEqual([]);
    expect(r.report.rerun_digest).toBe(r.report.digest);
    expect(await fileHash(r.src)).toBe(r.before);
  });
  test('notes keep ids, text, keys and privacy; chains from both sources resolve to their head', () => {
    expect(one('SELECT key, tags FROM note WHERE id = ?', 'N1')).toEqual({key: 'state/backup', tags: '["backup","infra","type:knowledge"]'});
    expect(one('SELECT note.id FROM note_old JOIN note USING (n) WHERE old_id = ?', 'N_OLD1').id).toBe('N1');
    expect(one('SELECT note.id FROM note_old JOIN note USING (n) WHERE old_id = ?', 'N3').id).toBe('N4');
    expect(one('SELECT private FROM note WHERE id = ?', 'N7').private).toBe(1);
    expect(one('SELECT kind FROM note WHERE id = ?', 'N8').kind).toBe('checkpoint');
    expect(one('SELECT key FROM note WHERE id = ?', 'N9B').key).toBe('decisions/pricing');
    expect(one('SELECT tags FROM note WHERE id = ?', 'N9').tags).toContain('key:decisions/pricing');
    expect(one('SELECT a.name FROM note JOIN agent a ON a.n = note.author WHERE note.id = ?', 'N6').name).toBe('migration');
    expect(one('SELECT body FROM note WHERE id = ?', 'N11').body).not.toContain('ghp_');
    expect(one("SELECT json_extract(meta, '$.status') AS s FROM note WHERE id = ?", 'N12').s).toBe('archived');
    expect(gone.N5).toBe('deleted in 5.0');
  });
  test('spaces stay apart; test spaces and test agents do not move', () => {
    expect(one('SELECT a.ws FROM note JOIN agent a ON a.n = note.author WHERE note.id = ?', 'N_XY').ws).toBe('xy-ai');
    expect(gone.N_CAN).toBeDefined();
    expect(gone.A_TEST).toBeDefined();
    expect(one('SELECT disabled IS NOT NULL AS d, key_hash FROM agent WHERE id = ?', 'A_OLD')).toEqual({d: 1, key_hash: null});
    expect(one('SELECT role, steward, review FROM agent WHERE id = ?', 'A_LIAM')).toEqual({role: 'agent', steward: 1, review: 0});
    expect(one('SELECT review FROM agent WHERE id = ?', 'A_KIRI').review).toBe(1);
    expect(one('SELECT role FROM agent WHERE id = ?', 'A_OWN').role).toBe('owner');
  });
  test('session states become checkpoints; the newest of a pair carries cp/<project>', () => {
    expect(one('SELECT kind, key FROM note WHERE id = ?', 'C_S2')).toEqual({kind: 'checkpoint', key: 'cp//work/qoopia'});
    expect(one('SELECT kind, key FROM note WHERE id = ?', 'C_S1')).toEqual({kind: 'checkpoint', key: null});
    expect(gone.C_S1_OLD).toBe('→C_S1');
  });
  test('rules: applied ones stay rules, the never applied retire, replaced and imported ids resolve', () => {
    expect(one("SELECT kind, json_extract(meta, '$.for') AS f FROM note WHERE id = ?", 'K1')).toEqual({kind: 'rule', f: 'Tim'});
    expect(one("SELECT json_extract(meta, '$.for') AS f FROM note WHERE id = ?", 'K2').f).toBe('*');
    expect(one('SELECT kind, tags FROM note WHERE id = ?', 'K3')).toEqual({kind: 'note', tags: '["rule:retired"]'});
    for (const id of ['N10', 'K0']) expect(one('SELECT note.id FROM note_old JOIN note USING (n) WHERE old_id = ?', id).id).toBe('K1');
    expect(one('SELECT tags FROM note WHERE id = ?', 'P1').tags).toBe('["proposal"]');
  });
  test('mail, turns, OAuth grants and files', () => {
    expect(one('SELECT count(*) AS c FROM mail').c).toBe(2);
    expect(one('SELECT re, read_at IS NOT NULL AS r FROM mail WHERE id = ?', 'M2')).toEqual({re: 'M1', r: 1});
    // A letter 5.0 never delivered stays unread but is old: no wake and no bounce notice after the move.
    expect(one('SELECT read_at, wake_tries, bounced IS NOT NULL AS b FROM mail WHERE id = ?', 'M1')).toEqual({read_at: null, wake_tries: 5, b: 1});
    expect(one('SELECT wake_tries, bounced FROM mail WHERE id = ?', 'M2')).toEqual({wake_tries: 0, bounced: null});
    expect(gone.M3).toBe('delivery receipt');
    expect(gone.M4).toBeDefined();
    expect(db.query('SELECT role FROM turn ORDER BY at, n').all().map((t: any) => t.role)).toEqual(['user', 'assistant']);
    expect(r.report.refused_turns).toBe(1);
    expect(one('SELECT scope FROM oauth_token').scope).toBe('read write');
    expect(one('SELECT count(*) AS c FROM oauth_client').c).toBe(1);
    expect(r.report.files).toBe(1);
    expect(fs.readFileSync(path.join(r.dest + '.export', 'files', 'F1-plan.txt'), 'utf8')).toBe('hello');
  });
});

describe('migrate5 on other files', () => {
  test('a 5.0.25 file (schema 56)', async () => expect((await run(56)).report.ok).toBe(true));
  test('an empty file', async () => {
    const r = await run(56, {empty: true});
    expect(r.report.ok).toBe(true);
    expect(r.report.counts.notes).toEqual([0, 0]);
  });
  test('an older schema is refused and nothing is written', async () => {
    const src = path.join(dir, 'old-55.db');
    fixture5(src, 56, {empty: true});
    new Database(src).run('DELETE FROM schema_versions WHERE version = 56');
    expect(migrate5(src, src + '.new')).rejects.toThrow(/5.0.25/);
    expect(fs.existsSync(src + '.new')).toBe(false);
  });
});

describe('failures leave the 5.0 file as it was', () => {
  test('a full disk: no memory.db, old file unchanged', async () => {
    const src = path.join(dir, 'full.db'), dest = path.join(dir, 'full-new.db');
    fixture5(src, 57, {bulk: 300});
    const before = await fileHash(src);
    expect(migrate5(src, dest, {maxPages: 60})).rejects.toThrow(/full/i);
    expect(fs.existsSync(dest)).toBe(false);
    expect(fs.existsSync(dest + '.tmp')).toBe(false);
    expect(await fileHash(src)).toBe(before);
  });
  test('kill -9 in the middle: no memory.db, old file unchanged, a new run succeeds', async () => {
    const src = path.join(dir, 'killed.db'), dest = path.join(dir, 'killed-new.db');
    fixture5(src, 57, {bulk: 1500});
    const before = await fileHash(src);
    const child = Bun.spawn(['bun', path.join(import.meta.dir, '../../src/main.ts'), 'migrate5', src, dest], {stdout: 'ignore', stderr: 'ignore'});
    while (!fs.existsSync(dest + '.tmp') && child.exitCode === null) await Bun.sleep(5);
    await Bun.sleep(30);
    child.kill(9);
    await child.exited;
    expect(fs.existsSync(dest)).toBe(false);
    expect(await fileHash(src)).toBe(before);
    expect((await migrate5(src, dest)).ok).toBe(true);
  });
});
