/** The 30-day journal of turns: only what the human and the agent said. Tool output and images are
 * refused, every refusal is explicit and per turn, nothing is summarised by a model (decision Р3). */
import type {DB} from './db.ts';
import {type Agent, type Who, byN, find, readsAllSessions} from './agents.ts';
import {fail} from './errors.ts';
import {sha256} from './hash.ts';
import {redact} from './secrets.ts';
import {day, minute} from './notes.ts';

export const TURN = {chars: 32_000, sessionTurns: 2_000, sessionChars: 2_000_000, days: 30};
const BINARY = /data:[\w.+-]+\/[\w.+-]+;base64,|[A-Za-z0-9+/=]{1000,}/;
type TurnIn = {uid?: unknown; role?: unknown; at?: unknown; text?: unknown};

/** The agent a runtime acts for: itself, an agent it wakes, or anyone for the owner. */
export function actingFor(db: DB, who: Who, name: string | undefined): Agent {
  if (!name || name === who.agent.name) return who.agent;
  const a = find(db, who.agent.ws, name);
  if (!a) fail('NOT_FOUND', `no agent named ${JSON.stringify(name)}`);
  if (who.agent.role !== 'owner' && !(who.agent.role === 'runtime' && a!.runtime === who.agent.n)) fail('FORBIDDEN', `this key does not act for ${name}`);
  return a!;
}
export function addTurns(db: DB, who: Who, b: {agent?: string; session?: unknown; project?: unknown; turns?: unknown}) {
  const agent = actingFor(db, who, b.agent);
  if (typeof b.session !== 'string' || !b.session || b.session.length > 200) fail('INVALID_INPUT', 'session is the runtime session id');
  if (!Array.isArray(b.turns) || b.turns.length > 500) fail('INVALID_INPUT', 'turns is a list of up to 500 {uid, role, at, text}');
  const session = b.session as string, project = typeof b.project === 'string' ? b.project.slice(0, 200) : null;
  const accepted: string[] = [], refused: Record<string, unknown>[] = [];
  let {c, s} = db.query('SELECT count(*) AS c, coalesce(sum(length(body)), 0) AS s FROM turn WHERE agent = ? AND session = ?').get(agent.n, session) as {c: number; s: number};
  const has = db.query('SELECT 1 FROM turn WHERE agent = ? AND session = ? AND uid = ?');
  const put = db.query('INSERT INTO turn(agent, session, uid, project, role, body, hash, at) VALUES (?,?,?,?,?,?,?,?)');
  db.transaction(() => {
    for (const t of b.turns as TurnIn[]) {
      const uid = typeof t?.uid === 'string' && t.uid ? t.uid.slice(0, 240) : null;
      if (!uid) { refused.push({uid: null, error: 'INVALID_INPUT', message: 'uid is required'}); continue; }
      if (has.get(agent.n, session, uid)) { accepted.push(uid); continue; }
      if (t.role !== 'user' && t.role !== 'assistant') { refused.push({uid, error: 'ROLE', message: 'only user and assistant turns are kept'}); continue; }
      if (typeof t.text !== 'string' || !t.text.trim()) { refused.push({uid, error: 'INVALID_INPUT', message: 'text is required'}); continue; }
      if (t.text.length > TURN.chars) { refused.push({uid, error: 'TOO_LARGE', limit: TURN.chars, got: t.text.length}); continue; }
      if (BINARY.test(t.text)) { refused.push({uid, error: 'BINARY', message: 'images and base64 are not kept'}); continue; }
      if (c + 1 > TURN.sessionTurns || s + t.text.length > TURN.sessionChars) { refused.push({uid, error: 'SESSION_FULL', limit: TURN.sessionTurns, chars: TURN.sessionChars}); continue; }
      const at = typeof t.at === 'number' ? t.at : typeof t.at === 'string' && !Number.isNaN(Date.parse(t.at)) ? Date.parse(t.at) : Date.now();
      const body = redact(t.text).text;
      put.run(agent.n, session, uid, project, t.role, body, sha256(body), Math.min(at, Date.now() + 60_000));
      c++; s += body.length; accepted.push(uid);
    }
  })();
  return {accepted, refused};
}

const scope = (who: Agent): {sql: string; p: Record<string, string | number>} => readsAllSessions(who) ? {sql: 'a.ws = $ws', p: {ws: who.ws}} : {sql: 'turn.agent = $me', p: {me: who.n}};
/** recall({kind: "session"}): the sessions, newest first; with a query, turns containing every word. */
export function sessions(db: DB, who: Who, a: {query?: string; limit: number; since: number}) {
  const s = scope(who.agent), since = Math.max(a.since, Date.now() - TURN.days * 86400e3);
  if (!a.query?.trim()) {
    const rows = db.query(`SELECT turn.session, a.name, max(turn.project) AS project, count(*) AS turns, min(turn.at) AS first, max(turn.at) AS last
      FROM turn JOIN agent a ON a.n = turn.agent WHERE ${s.sql} AND turn.at >= $since GROUP BY turn.agent, turn.session ORDER BY last DESC LIMIT ${a.limit + 1}`)
      .all({...s.p, since}) as {session: string; name: string; project: string | null; turns: number; first: number; last: number}[];
    return {hits: rows.slice(0, a.limit).map(r => ({id: 'session/' + r.session, kind: 'session', by: r.name, at: day(r.last),
      ...(r.project ? {project: r.project} : {}), turns: r.turns, from: minute(r.first)})), left: Math.max(0, rows.length - a.limit)};
  }
  const words = a.query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const like = words.map((_, i) => `instr(lower(turn.body), $w${i}) > 0`).join(' AND ');
  const rows = db.query(`SELECT turn.session, turn.body, turn.at, turn.role, a.name FROM turn JOIN agent a ON a.n = turn.agent
    WHERE ${s.sql} AND turn.at >= $since AND ${like} ORDER BY turn.at DESC LIMIT ${a.limit + 1}`)
    .all({...s.p, since, ...Object.fromEntries(words.map((w, i) => ['w' + i, w]))}) as {session: string; body: string; at: number; role: string; name: string}[];
  return {hits: rows.slice(0, a.limit).map(r => {
    const i = Math.max(0, r.body.toLowerCase().indexOf(words[0]!) - 150), text = r.body.slice(i, i + 600);
    return {id: 'session/' + r.session, kind: 'session', by: r.name, at: minute(r.at), role: r.role, text, more: r.body.length - text.length};
  }), left: Math.max(0, rows.length - a.limit)};
}
/** read({ids: ["session/<id>"]}): the turns in order, as text. */
export function readSession(db: DB, who: Who, id: string, o: {max_chars?: number; from?: number}) {
  const s = scope(who.agent);
  const rows = db.query(`SELECT turn.role, turn.body, turn.at, turn.agent FROM turn JOIN agent a ON a.n = turn.agent WHERE ${s.sql} AND turn.session = $id ORDER BY turn.at, turn.n`)
    .all({...s.p, id}) as {role: string; body: string; at: number; agent: number}[];
  if (!rows.length) return {id: 'session/' + id, error: 'NOT_FOUND', message: 'no such session visible to you (sessions are kept 30 days)'};
  const all = rows.map(r => `[${r.role} ${minute(r.at)}]\n${r.body}`).join('\n\n');
  const from = Math.max(0, o.from ?? 0), text = all.slice(from, from + Math.min(o.max_chars ?? 6000, 20_000));
  return {id: 'session/' + id, kind: 'session', by: byN(db, rows[0]!.agent)?.name ?? '?', at: minute(rows.at(-1)!.at), turns: rows.length, text, more: Math.max(0, all.length - from - text.length)};
}
