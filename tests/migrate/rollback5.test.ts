/** Gate 7 (TZ §7): rollback5 carries everything written in 6.0 back into a copy of the frozen 5.0 file,
 * with the same ids, authors and times; the frozen file is not touched. */
import {afterAll, expect, test} from 'bun:test';
import {Database} from 'bun:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileHash, migrate5} from '../../src/migrate/migrate5.ts';
import {rollback5} from '../../src/migrate/rollback5.ts';
import {openDb} from '../../src/core/db.ts';
import {byKey, rotateKey, type Who} from '../../src/core/agents.ts';
import {remember} from '../../src/core/notes.ts';
import {send, markRead} from '../../src/core/mail.ts';
import {addTurns} from '../../src/core/turns.ts';
import {KEYS, fixture5} from './fixture5.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-rb-'));
afterAll(() => fs.rmSync(dir, {recursive: true, force: true}));
test('what 6.0 wrote after the move comes back to 5.0', async () => {
  const frozen = path.join(dir, 'qoopia.db'), memory = path.join(dir, 'memory.db'), back = path.join(dir, 'qoopia-back.db');
  fixture5(frozen, 57);
  expect((await migrate5(frozen, memory)).ok).toBe(true);
  const before = await fileHash(frozen);
  const db = openDb(memory);
  const who = (key: string): Who => ({agent: byKey(db, key)!, via: 'mcp', auth: 'key', scope: 'write', keyId: null});
  const tim = who(KEYS.tim), liam = who(KEYS.liam);
  const fresh = remember(db, tim, {text: 'Written in 6.0', key: 'v6/new', tags: ['type:decision', 'x']});
  remember(db, tim, {id: 'N1', text: 'Backup runs at 05:30 now'});
  const rule = remember(db, tim, {kind: 'rule', text: 'Check the gates before a rollout'});
  const letter = send(db, tim, {to: 'Liam', text: 'Rolled back?'});
  markRead(db, liam, ['M1']);
  addTurns(db, tim, {session: 'S-new', project: '/work/q6', turns: [{uid: 'x1', role: 'user', text: 'after the move'}]});
  rotateKey(db, liam.agent);
  db.close();
  const r = rollback5(memory, frozen, back);
  expect(r).toMatchObject({notes: 2, rules: 1, mail: 1, turns: 1});
  expect(await fileHash(frozen)).toBe(before);
  const old = new Database(back, {readonly: true});
  const one = (sql: string, ...p: unknown[]) => old.query(sql).get(...(p as [])) as any;
  expect(one('SELECT text, type, subject_key, agent_id FROM notes WHERE id = ?', fresh.id)).toEqual({text: 'Written in 6.0', type: 'decision', subject_key: 'v6/new', agent_id: 'A_TIM'});
  expect(one('SELECT text FROM notes WHERE id = ?', 'N1').text).toBe('Backup runs at 05:30 now');
  expect(one('SELECT scope, agent_id, status FROM canons WHERE id = ?', rule.id)).toEqual({scope: 'agent', agent_id: 'A_TIM', status: 'active'});
  expect(one('SELECT session_id, sender_agent_id, recipient_agent_id, body FROM agent_comm_messages WHERE id = ?', letter.id))
    .toEqual({session_id: letter.thread, sender_agent_id: 'A_TIM', recipient_agent_id: 'A_LIAM', body: 'Rolled back?'});
  expect(one('SELECT delivered_at IS NOT NULL AS d FROM agent_comm_messages WHERE id = ?', 'M1').d).toBe(1);
  expect(one('SELECT content, ingest_uuid FROM session_messages WHERE session_id = ?', 'S-new')).toEqual({content: 'after the move', ingest_uuid: 'x1'});
  expect(one('SELECT api_key_hash = ? AS same FROM agents WHERE id = ?', new Bun.CryptoHasher('sha256').update(KEYS.liam).digest('hex'), 'A_LIAM').same).toBe(0);
  expect(one('PRAGMA integrity_check').integrity_check).toBe('ok');
  old.close();
});
