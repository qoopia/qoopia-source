/** Agents, their keys and roles. A key is stored as SHA-256 hex of the token, the 5.0.x formula, so
 * every key of the fleet, the gateway and external installs keeps working without reissue (plan §10). */
import type {DB} from './db.ts';
import {fail} from './errors.ts';
import {hex, sha256} from './hash.ts';
import {ulid} from './ulid.ts';

export type Role = 'owner' | 'operator' | 'runtime' | 'agent';
export type Agent = {n: number; id: string; name: string; ws: string; role: Role; steward: number; review: number;
  runtime: number | null; key_hash: string | null; prev_hash: string | null; prev_until: number | null;
  created: number; seen: number | null; waited: number | null; briefed: number | null; disabled: number | null};
export type Via = 'mcp' | 'script' | 'http' | 'cli' | 'ui';
/** Who is calling: the agent of the key or OAuth token, how, and with which scope. */
export type Who = {agent: Agent; via: Via; auth: 'key' | 'oauth' | 'local'; scope: 'read' | 'write'; keyId: string | null; run?: number};

export const keyHash = (token: string) => hex(sha256(token));
const ROTATION_OVERLAP = 24 * 3600_000;

export function byKey(db: DB, token: string): Agent | null {
  if (!/^[A-Za-z0-9_.~+/=-]{16,200}$/.test(token)) return null;
  const h = keyHash(token), now = Date.now();
  const a = db.query('SELECT * FROM agent WHERE disabled IS NULL AND (key_hash = ? OR (prev_hash = ? AND prev_until > ?))').get(h, h, now) as Agent | null;
  if (a && (!a.seen || now - a.seen > 60_000)) db.run('UPDATE agent SET seen = ? WHERE n = ?', [now, a.n]);
  return a;
}
export const byN = (db: DB, n: number) => db.query('SELECT * FROM agent WHERE n = ?').get(n) as Agent | null;
/** An agent of the caller's space by name, or any agent by its id. */
export function find(db: DB, ws: string, ref: string): Agent | null {
  return (db.query('SELECT * FROM agent WHERE disabled IS NULL AND ws = ? AND name = ? COLLATE NOCASE').get(ws, ref)
    ?? db.query('SELECT * FROM agent WHERE id = ? AND ws = ?').get(ref, ws)) as Agent | null;
}
export const names = (db: DB, ws: string) =>
  (db.query("SELECT name FROM agent WHERE ws = ? AND disabled IS NULL AND role != 'operator' ORDER BY name").all(ws) as {name: string}[]).map(r => r.name);
export const newKey = () => 'q_' + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

export function addAgent(db: DB, a: {name: string; ws?: string; role?: Role; steward?: boolean; review?: boolean; runtime?: number | null}) {
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,62}$/u.test(a.name)) fail('INVALID_INPUT', 'agent name: letters, digits, space, dot, dash, underscore; up to 63');
  const ws = a.ws ?? 'main';
  if (find(db, ws, a.name)) fail('CONFLICT', `an agent named ${a.name} already exists`);
  const key = newKey(), now = Date.now();
  const n = Number(db.run('INSERT INTO agent(id, name, ws, role, steward, review, runtime, key_hash, created) VALUES (?,?,?,?,?,?,?,?,?)',
    [ulid(now), a.name, ws, a.role ?? 'agent', a.steward ? 1 : 0, a.review ? 1 : 0, a.runtime ?? null, keyHash(key), now]).lastInsertRowid);
  return {agent: byN(db, n)!, key};
}
/** A new key; the old one keeps working for 24 hours (30.10 a rotation without overlap gave 202 856 refusals). */
export function rotateKey(db: DB, agent: Agent) {
  const key = newKey();
  db.run('UPDATE agent SET prev_hash = key_hash, prev_until = ?, key_hash = ? WHERE n = ?', [Date.now() + ROTATION_OVERLAP, keyHash(key), agent.n]);
  return key;
}
export function disable(db: DB, agent: Agent) {
  db.run('UPDATE agent SET disabled = ?, key_hash = NULL, prev_hash = NULL WHERE n = ?', [Date.now(), agent.n]);
}
/** May `who` change what `author` wrote? The author, a steward of the space and the owner. */
export function mayEdit(who: Agent, author: Agent) {
  return who.n === author.n || (who.ws === author.ws && (who.steward === 1 || who.role === 'owner'));
}
/** Owner, steward and reviewer read every session of their space (the nightly review reads them). */
export const readsAllSessions = (a: Agent) => a.role === 'owner' || a.steward === 1 || a.review === 1;
/** Memory and mail are not the operator's: it manages agents and keys only. */
export const mustUseMemory = (who: Who) => {
  if (who.agent.role === 'operator') fail('FORBIDDEN', 'the operator role manages agents and keys and does not use memory');
};
export const mustWrite = (who: Who) => {
  if (who.scope !== 'write') fail('FORBIDDEN', 'this connection may only read; connect with write access to save or send');
  mustUseMemory(who);
};
/** Managing agents and keys: the owner or an operator, over a connection that may write. */
export const mustManage = (who: Who) => {
  if (who.scope !== 'write') fail('FORBIDDEN', 'this connection may only read; managing agents and keys needs write access');
  if (who.agent.role !== 'owner' && who.agent.role !== 'operator') fail('FORBIDDEN', 'agent management is for the owner and the operator');
};
/** What an operator may manage: plain agents and runtimes of its own space, without stewardship or review, and
 * not a runtime that wakes such an agent (its key acts for them). The owner manages every agent. */
export function mayManage(db: DB, me: Agent, target: Agent) {
  if (me.role === 'owner') return target;
  const plain = me.role === 'operator' && target.ws === me.ws && (target.role === 'agent' || target.role === 'runtime') && !target.steward && !target.review
    && !db.query("SELECT 1 FROM agent WHERE runtime = ? AND disabled IS NULL AND (role IN ('owner','operator') OR steward = 1 OR review = 1)").get(target.n);
  if (!plain) fail('FORBIDDEN', 'the operator manages only plain agents and runtimes of its own space');
  return target;
}
