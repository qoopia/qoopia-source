/** A fresh memory file with an owner, a steward and two agents, for core tests. Synthetic only. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openDb, type DB} from '../../src/core/db.ts';
import {addAgent, type Agent, type Who} from '../../src/core/agents.ts';

export function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-core-'));
  const db = openDb(path.join(dir, 'memory.db'), {create: true});
  const owner = addAgent(db, {name: 'owner', role: 'owner'}), liam = addAgent(db, {name: 'liam', steward: true});
  const tim = addAgent(db, {name: 'tim'}), aidan = addAgent(db, {name: 'aidan'}), xy = addAgent(db, {name: 'xy', ws: 'family'});
  const who = (a: Agent, scope: 'read' | 'write' = 'write'): Who => ({agent: a, via: 'mcp', auth: 'key', scope, keyId: null});
  return {dir, db, who, owner: owner.agent, liam: liam.agent, tim: tim.agent, aidan: aidan.agent, xy: xy.agent, keys: {owner: owner.key, tim: tim.key},
    close: () => { db.close(); fs.rmSync(dir, {recursive: true, force: true}); }};
}
export type Fresh = ReturnType<typeof fresh>;
export const reopen = (db: DB) => db;
