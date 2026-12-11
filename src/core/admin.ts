/** The owner's procedures: fsck, snapshot, erase, export since a change, usage. Reached through
 * /v1/admin and the CLI socket, never through memory verbs. */
import fs from 'node:fs';
import path from 'node:path';
import type {DB} from './db.ts';
import {hex, mailHash, sha256, versionHash} from './hash.ts';
import type {Agent, Who} from './agents.ts';
import {addAgent, byKey, disable, find, mayManage, rotateKey} from './agents.ts';
import {fail} from './errors.ts';
import {metaGet, metaSet} from './db.ts';
import {pairCode} from './status.ts';
import {approve, pendingList} from './oauth.ts';
import {config} from './config.ts';
import {VERSION} from './version.ts';
import {sandboxes} from './sandbox.ts';

/** Recomputes every fingerprint from the stored columns and checks the file. */
export function fsck(db: DB) {
  const bad: string[] = [];
  const integrity = (db.query('PRAGMA quick_check').all() as {quick_check: string}[]).map(r => r.quick_check);
  if (integrity.join() !== 'ok') bad.push('integrity: ' + integrity.slice(0, 3).join('; '));
  const fk = db.query('PRAGMA foreign_key_check').all();
  if (fk.length) bad.push(`foreign keys: ${fk.length} broken`);
  const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
  let notes = 0, old = 0, mail = 0, turns = 0;
  for (const r of db.query('SELECT id, key, kind, body, tags, meta, private, hash, vh FROM note').iterate() as Iterable<any>) {
    notes++;
    if (!same(sha256(r.body), r.hash)) bad.push(`note ${r.id}: body does not match its hash`);
    else if (!same(versionHash(r), r.vh)) bad.push(`note ${r.id}: version hash does not match`);
  }
  for (const r of db.query('SELECT n, seq, old_id, kind, body, tags, meta, hash, vh FROM note_old').iterate() as Iterable<any>) {
    old++;
    if (!same(sha256(r.body), r.hash)) bad.push(`version ${r.old_id ?? r.n + ':' + r.seq}: body does not match its hash`);
  }
  for (const r of db.query('SELECT m.id, m.thread, m.body, m.dedupe, s.id AS s, t.id AS t FROM mail m JOIN agent s ON s.n = m.sender JOIN agent t ON t.n = m.rcpt').iterate() as Iterable<any>) {
    mail++;
    if (!same(mailHash(r.s, r.t, r.thread === r.id ? '' : r.thread, r.body), r.dedupe)) bad.push(`mail ${r.id}: does not match its fingerprint`);
  }
  for (const r of db.query('SELECT n, body, hash FROM turn').iterate() as Iterable<any>) {
    turns++;
    if (!same(sha256(r.body), r.hash)) bad.push(`turn ${r.n}: body does not match its hash`);
  }
  try { db.run("INSERT INTO note_fts(note_fts, rank) VALUES ('integrity-check', 1)"); }
  catch (e) { bad.push('search index does not match the notes: ' + String((e as Error).message).slice(0, 80)); }
  return {ok: bad.length === 0, notes, versions: old, mail, turns, bad: bad.slice(0, 100)};
}

/** A byte-exact copy through serialize → temporary file → fsync → rename; no second process, no VACUUM.
 * Keeps the newest `keep` snapshots in `dir`. */
export function snapshot(db: DB, dir: string, keep = 7) {
  const t = performance.now();
  fs.mkdirSync(dir, {recursive: true, mode: 0o700});
  const name = `memory-${new Date().toISOString().replace(/[:.]/g, '-')}.db`, file = path.join(dir, name);
  const bytes = db.serialize();
  const fd = fs.openSync(file + '.tmp', 'w', 0o600);
  try { fs.writeSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(file + '.tmp', file);
  const all = fs.readdirSync(dir).filter(f => /^memory-.*\.db$/.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - keep))) fs.rmSync(path.join(dir, f));
  return {file, bytes: bytes.byteLength, sha256: hex(sha256(bytes)), ms: Math.round(performance.now() - t)};
}

/** Erases a note (with its versions and vectors), a letter, or a session's turns, then rewrites the WAL.
 * The report names the copies this cannot reach. */
export function erase(db: DB, ref: string) {
  const res = db.transaction(() => {
    if (ref.startsWith('session/')) return db.run('DELETE FROM turn WHERE session = ?', [ref.slice(8)]).changes;
    const n = db.query('SELECT n FROM note WHERE id = ? UNION SELECT n FROM note_old WHERE old_id = ?').get(ref, ref) as {n: number} | null;
    if (n) return db.run('DELETE FROM note WHERE n = ?', [n.n]).changes;
    return db.run('DELETE FROM mail WHERE id = ?', [ref]).changes;
  })();
  db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  return {erased: res, still_in: ['nightly copies on this machine and off-site, until they rotate', 'the append-only copy, until its owner prunes it',
    'the frozen 5.0 file, if the record is older than the move', 'gateway logs written before their change']};
}

/** Everything changed after `seq` (and turns after `at`): what rollback5 carries back to 5.0. */
export function exportSince(db: DB, seq: number, at: number) {
  return {
    agents: db.query('SELECT * FROM agent').all(),
    notes: db.query('SELECT note.*, a.id AS author_id FROM note JOIN agent a ON a.n = note.author WHERE note.seq > ? ORDER BY note.seq').all(seq),
    mail: db.query('SELECT mail.*, s.id AS sender_id, t.id AS rcpt_id FROM mail JOIN agent s ON s.n = mail.sender JOIN agent t ON t.n = mail.rcpt WHERE mail.n > ? ORDER BY mail.n').all(seq),
    turns: db.query('SELECT turn.*, a.id AS agent_id FROM turn JOIN agent a ON a.n = turn.agent WHERE turn.at > ? ORDER BY turn.n').all(at),
    moved_from: JSON.parse(metaGet(db, 'moved_from') ?? '{}'),
  };
}

/** Calls per operation and old name over `days`; with `quiet`, what went uncalled (candidates to deprecate). */
export function usage(db: DB, days = 60) {
  const since = Date.now() - days * 86400e3;
  const ops = db.query('SELECT op, alias, count(*) AS calls, sum(ok = 0) AS failed FROM call WHERE at >= ? GROUP BY op, alias ORDER BY calls DESC').all(since);
  return {days, ops};
}


const AGENT_OPS = new Set(['agents', 'agent.add', 'agent.disable', 'agent.rotate', 'agent.set']);
/** What a connection that may only read can still ask for. Everything else changes something or hands out keys. */
const READ_OPS = new Set(['agents', 'usage', 'fsck', 'status', 'oauth.pending']);
const ROLES = ['owner', 'operator', 'runtime', 'agent'];
/** POST /v1/admin and the CLI: the owner's procedures; the operator only manages plain agents and runtimes of its
 * own space (agents.ts mayManage) and never sees memory. */
export async function adminOp(db: DB, who: Who, b: any) {
  const op = String(b?.op ?? ''), me = who.agent, operator = me.role === 'operator';
  if (me.role !== 'owner' && !(operator && AGENT_OPS.has(op))) fail('FORBIDDEN', 'this is for the owner of the installation');
  if (who.scope !== 'write' && !READ_OPS.has(op)) fail('FORBIDDEN', 'this connection may only read; managing agents and keys needs write access');
  if (me.n === 0 && !(op === 'agent.add' && b.role === 'owner')) fail('FORBIDDEN', 'this installation has no owner yet: qoopia agent add <name> --role owner');
  /** An agent by name in the caller's space; the owner may also name one of another space (family spaces). */
  const target = () => mayManage(db, me, find(db, me.ws, String(b.name ?? '')) ?? (me.role === 'owner' ? anySpace(String(b.name ?? '')) : null)
    ?? fail('NOT_FOUND', `no agent named ${JSON.stringify(b.name ?? '')}`));
  const anySpace = (name: string) => {
    const rows = db.query('SELECT n FROM agent WHERE disabled IS NULL AND (name = ? COLLATE NOCASE OR id = ?)').all(name, name) as {n: number}[];
    return rows.length === 1 ? (db.query('SELECT * FROM agent WHERE n = ?').get(rows[0]!.n) as Agent) : null;
  };
  /** The operator gives only the plain roles in its own space and never stewardship or review. */
  const plainOnly = (role: unknown, ws: unknown) => {
    if (role !== undefined && !ROLES.includes(String(role))) fail('INVALID_INPUT', 'role is owner, operator, runtime or agent');
    if (operator && ((role !== undefined && role !== 'agent' && role !== 'runtime') || (ws !== undefined && ws !== me.ws) || b.steward || b.review))
      fail('FORBIDDEN', 'the operator gives only the roles agent and runtime in its own space, without stewardship or review');
  };
  switch (op) {
    case 'agents': return db.query(`SELECT id, name, ws, role, steward, review, (SELECT name FROM agent r WHERE r.n = agent.runtime) AS runtime, seen, waited, briefed, disabled FROM agent
      ${operator ? 'WHERE ws = ?' : ''} ORDER BY ws, name`).all(...(operator ? [me.ws] : []));
    case 'agent.add': {
      plainOnly(b.role, b.ws);
      const runtime = b.runtime ? (find(db, me.ws, b.runtime) ?? fail('NOT_FOUND', 'no such runtime agent')).n : null;
      const r = addAgent(db, {name: String(b.name ?? ''), ws: b.ws ?? me.ws, role: b.role, steward: !!b.steward, review: !!b.review, runtime});
      return {id: r.agent.id, name: r.agent.name, key: r.key, note: 'the key is shown once'};
    }
    case 'agent.disable': disable(db, target()); return {ok: true};
    case 'agent.rotate': return {key: rotateKey(db, target()), note: 'the old key works for 24 more hours'};
    case 'agent.set': {
      const a = target();
      plainOnly(b.role, undefined);
      const runtime = b.runtime === null ? null : b.runtime ? (find(db, me.ws, b.runtime) ?? fail('NOT_FOUND', 'no such runtime agent')).n : a.runtime;
      db.run('UPDATE agent SET role = ?, steward = ?, review = ?, runtime = ? WHERE n = ?',
        [b.role ?? a.role, b.steward === undefined ? a.steward : b.steward ? 1 : 0, b.review === undefined ? a.review : b.review ? 1 : 0, runtime, a.n]);
      return {ok: true};
    }
    case 'key.check': return {agent: byKey(db, String(b.key ?? ''))?.name ?? null};
    case 'plain': metaSet(db, 'plain:' + String(b.connection), b.on === false ? '' : '1'); return {ok: true};
    case 'usage': return usage(db, Number(b.days ?? 60));
    case 'fsck': return fsck(db);
    case 'snapshot': return snapshot(db, b.dir ?? path.join(config.dataDir, 'snapshots'), Number(b.keep ?? 7));
    case 'erase': return erase(db, String(b.ref ?? ''));
    case 'export': return exportSince(db, Number(b.seq ?? 0), Number(b.at ?? 0));
    case 'oauth.pending': return pendingList(db, me.ws);
    case 'oauth.approve': return approve(db, String(b.code ?? ''), me.ws, b.agent);
    case 'status': return status(db);
    case 'device.pair': return pairCode();
    default: return fail('INVALID_INPUT', 'op is one of agents, agent.add, agent.disable, agent.rotate, agent.set, plain, usage, fsck, snapshot, erase, export, oauth.pending, oauth.approve, status, device.pair');
  }
}
export function status(db: DB) {
  const n = (sql: string) => (db.query(sql).get() as {c: number}).c;
  const size = fs.existsSync(path.join(config.dataDir, 'memory.db')) ? fs.statSync(path.join(config.dataDir, 'memory.db')).size : 0;
  return {version: VERSION, schema: metaGet(db, 'schema'), notes: n('SELECT count(*) AS c FROM note WHERE deleted IS NULL'), mail_unread: n('SELECT count(*) AS c FROM mail WHERE read_at IS NULL'),
    turns: n('SELECT count(*) AS c FROM turn'), agents: n('SELECT count(*) AS c FROM agent WHERE disabled IS NULL'), file_mb: Math.round(size / 1e5) / 10,
    rss_mb: Math.round(process.memoryUsage().rss / 1e5) / 10, sandboxes: sandboxes(),
    calls_7d: db.query('SELECT op, count(*) AS calls, sum(ok = 0) AS failed FROM call WHERE at > ? GROUP BY op ORDER BY calls DESC').all(Date.now() - 7 * 86400e3)};
}
/** GET /status: one read-only page for the owner. */
