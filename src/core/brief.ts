/** The start block: rules, the last checkpoint, the previous session, mail, who you are (plan §6, §9).
 * One set of rules renders to the same bytes every time, so the provider's prompt cache keeps working. */
import type {DB} from './db.ts';
import type {Agent} from './agents.ts';
import {byN} from './agents.ts';
import {day} from './notes.ts';

export type BriefEvent = 'startup' | 'clear' | 'compact' | 'resume';
const BUDGET = {rules: 4000, last: 1500, mail: 500};
const first = (s: string, n: number) => { const l = s.split('\n', 1)[0]!; return l.length > n ? l.slice(0, n - 1) + '…' : l; };
const fmt = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');

/** Rules for `a`: those for everyone first, then its own, each by the order they were written. */
export function rules(db: DB, a: Agent) {
  const rows = db.query(`SELECT note.id, note.body, json_extract(meta, '$.for') AS f FROM note JOIN agent w ON w.n = note.author
    WHERE note.kind = 'rule' AND note.deleted IS NULL AND w.ws = ? AND json_extract(meta, '$.status') IS NOT 'archived'
      AND json_extract(meta, '$.for') IN ('*', ?) ORDER BY (json_extract(meta, '$.for') != '*'), note.created, note.n`).all(a.ws, a.name) as {id: string; body: string; f: string}[];
  const lines: string[] = [];
  let used = 0, full = 0;
  for (const r of rows) {
    const whole = '- ' + r.body.replace(/\n+/g, ' ');
    if (used + whole.length <= BUDGET.rules) { lines.push(whole); used += whole.length + 1; full++; continue; }
    const short = `· ${r.id} ${first(r.body, 80)} — read ${r.id}`;
    if (used + short.length <= BUDGET.rules) { lines.push(short); used += short.length + 1; }
  }
  const overflow = (db.query(`SELECT count(*) AS c FROM note JOIN agent w ON w.n = note.author WHERE w.ws = ? AND note.deleted IS NULL
    AND note.tags LIKE '%"rule:overflow"%' AND json_extract(meta, '$.for') IN ('*', ?)`).get(a.ws, a.name) as {c: number}).c;
  if (!rows.length && !overflow) return '';
  return `[rules] ${full} of ${rows.length} in full` + (overflow ? `; ${overflow} not loaded (tag rule:overflow)` : '') + (lines.length ? '\n' + lines.join('\n') : '');
}
function last(db: DB, a: Agent, project?: string) {
  const row = (project && db.query("SELECT * FROM note WHERE author = ? AND key = ? AND deleted IS NULL").get(a.n, 'cp/' + project))
    || db.query("SELECT * FROM note WHERE author = ? AND kind = 'checkpoint' AND deleted IS NULL AND json_extract(meta, '$.status') IS NOT 'archived' ORDER BY at DESC").get(a.n);
  if (!row) return '';
  const r = row as {id: string; key: string | null; body: string; at: number};
  const head = r.body.slice(0, 1200), more = r.body.length - head.length;
  return `[last] ${r.key ?? 'checkpoint'} · ${day(r.at)} · ${r.id}${more ? ` · ${fmt(more)} more characters: read ${r.id}` : ''}\n${head}`;
}
function session(db: DB, a: Agent, current?: string) {
  const s = db.query('SELECT session, count(*) AS c, max(at) AS at FROM turn WHERE agent = ? AND session != ? GROUP BY session ORDER BY at DESC LIMIT 1')
    .get(a.n, current ?? '') as {session: string; c: number; at: number} | null;
  return s ? `[session] previous: session/${s.session} · ${s.c} turns · ${day(s.at)}` : '';
}
function mail(db: DB, a: Agent) {
  const rows = db.query('SELECT id, sender, body FROM mail WHERE rcpt = ? AND read_at IS NULL ORDER BY n').all(a.n) as {id: string; sender: number; body: string}[];
  const waiting = db.query(`SELECT DISTINCT r.name FROM mail m JOIN agent r ON r.n = m.sender WHERE m.rcpt = ? AND m.read_at IS NOT NULL AND m.at > ?
    AND NOT EXISTS (SELECT 1 FROM mail x WHERE x.thread = m.thread AND x.sender = ? AND x.n > m.n) LIMIT 5`).all(a.n, Date.now() - 86400e3, a.n) as {name: string}[];
  if (!rows.length && !waiting.length) return '';
  const list = rows.slice(0, 3).map(r => `${byN(db, r.sender)?.name ?? '?'} «${first(r.body, 60)}» (${r.id})`).join('; ');
  const line = `[mail] unread ${rows.length}${list ? ': ' + list : ''}` + (waiting.length ? `; waiting for your reply: ${waiting.length} (${waiting.map(w => w.name).join(', ')})` : '');
  return line.slice(0, BUDGET.mail);
}
function owner(db: DB, a: Agent) {
  if (a.role !== 'owner') return '';
  const rows = db.query(`SELECT note.id, note.body FROM note JOIN agent w ON w.n = note.author WHERE w.ws = ? AND note.deleted IS NULL
    AND note.tags LIKE '%"proposal"%' AND json_extract(meta, '$.status') = 'pending' ORDER BY note.at DESC LIMIT 5`).all(a.ws) as {id: string; body: string}[];
  return rows.length ? '[owner] proposals waiting for you: ' + rows.map(r => `${first(r.body, 60)} (${r.id})`).join('; ') : '';
}
/** The block for `event`: after compaction without [last], on resume only [mail]. */
export function brief(db: DB, a: Agent, o: {event?: BriefEvent; project?: string; session?: string; now?: number} = {}) {
  const ev = o.event ?? 'startup';
  db.run('UPDATE agent SET briefed = ? WHERE n = ?', [Date.now(), a.n]);
  if (ev === 'resume') return mail(db, a);
  const parts = [rules(db, a), ev === 'compact' ? '' : last(db, a, o.project), ev === 'compact' ? '' : session(db, a, o.session), mail(db, a), owner(db, a),
    `[you] ${a.name} · ${day(o.now ?? Date.now())}`];
  return parts.filter(Boolean).join('\n');
}
