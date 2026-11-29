/** recall: one pipeline without flags or network (plan §7). An id or key first; FTS5 bm25 and the
 * built-in vectors, fused by RRF (k = 60); exactly `limit` rows, up to 600 characters each. */
import type {DB} from './db.ts';
import type {Who} from './agents.ts';
import {fail} from './errors.ts';
import {type NoteRow, KINDS, VISIBLE_SQL, archived, day, resolve, visParams} from './notes.ts';
import {byN} from './agents.ts';
import {embedderOk, nearest, queryVector} from './embed.ts';
import {sessions} from './turns.ts';

const STRUCTURAL = /["`()[\]{}\p{Cc}\p{Cs}]/gu, OPERATOR = /^(AND|OR|NOT|NEAR)$/i, INDEXABLE = /[\p{L}\p{N}]/u;
const LOGOGRAPHIC = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const STOP = new Set(('a an the and or but if of to in on at by for with from as is are was were be been being it its this that these those what which who whom ' +
  'when where why how do does did done we you he she they me my our your their them us about into there here have has had not no so can will would should could ' +
  'и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по ее мне было вот от меня еще нет о из ему ли если уже или ни быть был до вас ' +
  'там они тут где есть для мы тебя их чем была это этот эти того этого этой кто про при об над под без после через между мой моя наш').split(' '));
const RU_END = /(?:иями|ями|ами|иях|ого|его|ому|ему|ыми|ими|ией|ия|ие|ию|ии|ий|ая|яя|ое|ее|ые|ых|их|ый|ой|ую|юю|ым|им|ей|ом|ем|ам|ям|ах|ях|ов|ев|а|я|о|е|ы|и|у|ю|ь|й)$/;
/** Words of a query FTS5 can match, lower-cased; 5.0.26 rules (fts-query.ts). */
export function terms(q: string) {
  return q.slice(0, 2000).replace(STRUCTURAL, ' ').split(/\s+/).filter(t => t && !OPERATOR.test(t)).map(t => t.toLowerCase())
    .filter(t => INDEXABLE.test(t) && ([...t].length >= 2 || LOGOGRAPHIC.test(t)));
}
export const stem = (w: string) => {
  if (!/^[а-яё]{4,}$/.test(w)) return w;
  const e = RU_END.exec(w)?.[0] ?? '';
  return [...w].length - e.length >= 3 ? w.slice(0, w.length - e.length) : w;
};
function yo(t: string) {
  const plain = t.replace(/ё/g, 'е'), out = new Set([t, plain]);
  for (let i = plain.indexOf('е'); i >= 0 && out.size < 8; i = plain.indexOf('е', i + 1)) out.add(plain.slice(0, i) + 'ё' + plain.slice(i + 1));
  return [...out];
}
export function ftsMatch(q: string) {
  const all = terms(q), meaningful = all.filter(t => !STOP.has(t));
  return (meaningful.length ? meaningful : all).map(t => {
    const alt = [...new Set(yo(t).flatMap(v => [`"${v}"*`, `"${stem(v)}"*`]))];
    return alt.length === 1 ? alt[0] : `(${alt.join(' OR ')})`;
  }).join(' OR ');
}
export function since(s: string | undefined) {
  if (!s) return 0;
  const m = /^(\d+)\s*([hdwm])$/.exec(s.trim());
  if (m) return Date.now() - Number(m[1]) * {h: 3600e3, d: 86400e3, w: 604800e3, m: 2592000e3}[m[2] as 'h']!;
  const t = Date.parse(s);
  if (Number.isNaN(t)) fail('INVALID_INPUT', 'since is a duration like "24h", "7d" or a date like "2026-11-01"', {tool: 'recall', arguments: {query: '…', since: '7d'}});
  return t;
}
const SNIPPET = 600;
function snippet(body: string, words: string[], size: number) {
  if (body.length <= size) return body;
  const low = body.toLowerCase();
  let at = -1;
  for (const w of words) { const i = low.indexOf(stem(w)); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return body.slice(0, size);
  let start = Math.max(0, at - Math.floor(size / 4));
  const nl = body.lastIndexOf('\n', at);
  if (nl >= start - 80 && nl < at) start = nl + 1;
  return body.slice(start, start + size);
}
const coverage = (words: string[], text: string) => {
  const c = words.filter(w => w.length >= 3 && !STOP.has(w)).map(stem);
  return c.length ? c.filter(w => text.toLowerCase().includes(w)).length / c.length : 0;
};

export type RecallArgs = {query?: string; limit?: number; kind?: string; tag?: string; since?: string};
export async function recall(db: DB, who: Who, a: RecallArgs) {
  const limit = a.limit ?? 5;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) fail('INVALID_INPUT', 'limit is a whole number from 1 to 50', {tool: 'recall', arguments: {query: a.query ?? '…', limit: 5}});
  if (a.kind === 'session') return sessions(db, who, {query: a.query, limit, since: since(a.since)});
  if (a.kind !== undefined && a.kind !== 'any' && !KINDS.includes(a.kind)) fail('INVALID_INPUT', 'kind is note, rule, checkpoint, session or any', {tool: 'recall', arguments: {query: a.query ?? '…', kind: 'note'}});
  const me = who.agent, p: Record<string, string | number> = {...visParams(me), since: since(a.since)};
  let where = `${VISIBLE_SQL} AND note.at >= $since`;
  if (a.kind && a.kind !== 'any') { where += ' AND note.kind = $kind'; p.kind = a.kind; }
  if (a.tag) { where += ' AND EXISTS (SELECT 1 FROM json_each(note.tags) WHERE value = $tag)'; p.tag = a.tag; }
  const live = `${where} AND json_extract(note.meta, '$.status') IS NOT 'archived'`;
  const q = a.query?.trim();
  const rows = (ns: number[]) => ns.map(n => db.query('SELECT * FROM note WHERE n = ?').get(n) as NoteRow);
  if (!q) {
    const total = (db.query(`SELECT count(*) AS c FROM note JOIN agent a ON a.n = note.author WHERE ${live}`).get(p) as {c: number}).c;
    const ns = (db.query(`SELECT note.n FROM note JOIN agent a ON a.n = note.author WHERE ${live} ORDER BY note.at DESC LIMIT ${limit}`).all(p) as {n: number}[]).map(r => r.n);
    return {hits: rows(ns).map(r => hit(db, r, [], SNIPPET)), left: Math.max(0, total - limit)};
  }
  const words = terms(q), score = new Map<number, number>();
  const exact = !/\s/.test(q) ? resolve(db, me, q) : null;
  const first = exact && 'row' in exact ? exact.row.n : null;
  const m = ftsMatch(q);
  const fts = m ? (db.query(`SELECT note.n FROM note_fts JOIN note ON note.n = note_fts.rowid JOIN agent a ON a.n = note.author
    WHERE note_fts MATCH $m AND ${live} ORDER BY note_fts.rank LIMIT 20`).all({...p, m}) as {n: number}[]).map(r => r.n) : [];
  fts.forEach((n, i) => score.set(n, 1 / (60 + i + 1)));
  let degraded: string | undefined, sims = new Map<number, number>();
  if (embedderOk()) {
    try {
      const qv = await queryVector(q);
      const eligible = new Set((db.query(`SELECT note.n FROM note JOIN agent a ON a.n = note.author WHERE ${live}`).all(p) as {n: number}[]).map(r => r.n));
      const near = nearest(qv, n => eligible.has(n)).slice(0, 20);
      near.forEach((v, i) => { score.set(v.n, (score.get(v.n) ?? 0) + 1 / (60 + i + 1)); sims.set(v.n, v.sim); });
    } catch { degraded = 'lexical'; }
  } else degraded = 'lexical';
  let ranked = [...score].sort((x, y) => y[1] - x[1]).map(([n]) => n);
  if (!a.kind && !SESSIONISH.test(q)) ranked = capContext(db, ranked, me.n);
  if (first !== null) ranked = [first, ...ranked.filter(n => n !== first)];
  const top = rows(ranked.slice(0, limit));
  const size = limit <= 5 ? SNIPPET : Math.max(200, Math.floor(3400 / limit));
  const out: Record<string, unknown> = {hits: top.map(r => hit(db, r, words, size)), left: Math.max(0, ranked.length - limit)};
  const head = top.slice(0, 3);
  const cov = Math.max(0, ...head.map(r => coverage(words, r.body)));
  const cos = Math.max(-1, ...head.map(r => sims.get(r.n) ?? -1));
  if (first === null && (top.length === 0 || (cov < 0.6 && (degraded ? fts.length === 0 : cos < 0.86)))) out.weak = true;
  if (degraded) out.degraded = degraded;
  return out;
}
/** A question about sessions and handoffs wants checkpoints; any other question gets at most two
 * session-state notes (checkpoints of others, notes typed context) among its first ten (5.0.26 rule). */
const SESSIONISH = new RegExp(['\\bcontext\\b', '\\bhandoff', '\\bhand-off', '\\bcheckpoint', '\\bsession', '\\bsummary\\b', '\\brecap\\b', '\\bresume\\b',
  '\\bcontinuity\\b', '\\bwhere (?:did )?we (?:left|stop)', '\\blast time\\b', '\\bhistory\\b', '\\bwake\\b', '\\bpreviously\\b', 'контекст', 'сесси', 'выжимк',
  'хэндофф', 'хендофф', 'передач[аиу] дел', 'чекпоинт', 'чек-поинт', 'остановил', 'продолж', 'в прошлый раз', 'истори', 'что делали'].join('|'), 'iu');
function capContext(db: DB, ranked: number[], me: number) {
  const ctx = (n: number) => {
    const r = db.query('SELECT kind, author, tags FROM note WHERE n = ?').get(n) as {kind: string; author: number; tags: string};
    return (r.kind === 'checkpoint' && r.author !== me) || r.tags.includes('"type:context"');
  };
  const head: number[] = [], later: number[] = [];
  let seen = 0, i = 0;
  for (; i < ranked.length && head.length < 10; i++) (ctx(ranked[i]!) && ++seen > 2 ? later : head).push(ranked[i]!);
  return [...head, ...later, ...ranked.slice(i)];
}
function hit(db: DB, r: NoteRow, words: string[], size: number) {
  const text = snippet(r.body, words, size);
  const out: Record<string, unknown> = {id: r.id, kind: r.kind, by: byN(db, r.author)?.name ?? '?', at: day(r.at)};
  if (r.key) out.key = r.key;
  if (archived(r)) out.archived = true;
  out.text = text;
  out.more = r.body.length - text.length;
  return out;
}
