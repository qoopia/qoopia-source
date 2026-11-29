/** Notes: key → value with the hash of the stored bytes beside it. Rules and checkpoints are notes too;
 * earlier versions are rows of note_old. What was handed out is never changed in place (plan §5). */
import type {DB} from './db.ts';
import {nextSeq, metaGet} from './db.ts';
import {type Agent, type Who, byN, find, mayEdit, mustWrite} from './agents.ts';
import {fail} from './errors.ts';
import {checkKey, checkText, etag, hex, metaJson, sha256, tagsJson, versionHash} from './hash.ts';
import {redact} from './secrets.ts';
import {ulid} from './ulid.ts';

export type Kind = 'note' | 'rule' | 'checkpoint';
export type NoteRow = {n: number; id: string; author: number; editor: number; key: string | null; kind: Kind; body: string;
  tags: string; meta: string; private: number; hash: Uint8Array; vh: Uint8Array; seq: number; at: number; created: number; deleted: number | null};
export const KINDS = ['note', 'rule', 'checkpoint'];
const KEEP = {note: 10, rule: 10, checkpoint: 3};
export const LIMITS = {note: 100_000, checkpoint: 8_000, rules: 4_000, general: 1_200, read: 6_000, readMax: 20_000};

export const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const minute = (ms: number) => new Date(ms).toISOString().slice(0, 16) + 'Z';
export const archived = (r: {meta: string}) => r.meta.includes('"status":"archived"');

/** Can `who` see this note: same space, and private only to its author and the owner. */
export function visible(who: Agent, row: NoteRow, author?: Agent | null) {
  const a = author ?? null;
  if (row.deleted) return false;
  if (a && a.ws !== who.ws) return false;
  return !row.private || row.author === who.n || who.role === 'owner';
}
export const VISIBLE_SQL = `note.deleted IS NULL AND a.ws = $ws AND (note.private = 0 OR note.author = $me OR $owner = 1)`;
export const visParams = (who: Agent) => ({ws: who.ws, me: who.n, owner: who.role === 'owner' ? 1 : 0});

const gone = new WeakMap<DB, Record<string, string>>();
/** Ids of 5.0.x records that did not move (deleted, superseded automatic notes, test agents), and why. */
export function goneReason(db: DB, id: string) {
  let map = gone.get(db);
  if (!map) { map = JSON.parse(metaGet(db, 'gone') ?? '{}') as Record<string, string>; gone.set(db, map); }
  return map[id];
}
export function noteOut(db: DB, r: NoteRow, o: {maxChars?: number; from?: number; full?: boolean} = {}) {
  const by = byN(db, r.author)?.name ?? '?', from = Math.max(0, o.from ?? 0);
  const max = Math.min(o.maxChars ?? LIMITS.read, LIMITS.readMax);
  const text = r.body.slice(from, from + max);
  const out: Record<string, unknown> = {id: r.id, kind: r.kind, by, at: minute(r.at)};
  if (r.key) out.key = r.key;
  out.etag = etag(r.vh);
  if (o.full) {
    if (r.tags !== '[]') out.tags = JSON.parse(r.tags);
    if (r.meta !== '{}') out.meta = JSON.parse(r.meta);
    if (r.private) out.private = true;
  }
  out.text = text;
  out.more = Math.max(0, r.body.length - from - text.length);
  if (from) out.from = from;
  return out;
}
const bySql = (db: DB, sql: string, ...p: unknown[]) => db.query(sql).get(...(p as [])) as NoteRow | null;
/** A reference to a note: its id, an id it replaced in 5.0.x, the caller's key, or "author/key". */
export function resolve(db: DB, who: Agent, ref: string): {row: NoteRow; replaced?: string} | {error: string; message: string} {
  let row = bySql(db, 'SELECT * FROM note WHERE id = ?', ref), replaced: string | undefined;
  if (!row) {
    const old = db.query('SELECT n FROM note_old WHERE old_id = ?').get(ref) as {n: number} | null;
    if (old) { row = bySql(db, 'SELECT * FROM note WHERE n = ?', old.n); replaced = ref; }
  }
  if (!row) row = bySql(db, 'SELECT * FROM note WHERE author = ? AND key = ? AND deleted IS NULL', who.n, ref);
  if (!row && ref.includes('/')) {
    const cut = ref.indexOf('/'), author = find(db, who.ws, ref.slice(0, cut));
    if (author) row = bySql(db, 'SELECT * FROM note WHERE author = ? AND key = ? AND deleted IS NULL', author.n, ref.slice(cut + 1));
  }
  const why = !row && goneReason(db, ref);
  if (why && why.startsWith('→')) { row = bySql(db, 'SELECT * FROM note WHERE id = ?', why.slice(1)); replaced = ref; }
  if (row && visible(who, row, byN(db, row.author))) return {row, ...(replaced ? {replaced} : {})};
  if (why && !why.startsWith('→')) return {error: 'GONE', message: `${ref} did not move to Qoopia 6 (${why}); it stays in the frozen 5.0 file`};
  return {error: 'NOT_FOUND', message: `no note ${JSON.stringify(ref.slice(0, 80))} visible to you`};
}

export type Receipt = {id: string; etag: string; result: 'created' | 'updated' | 'unchanged'; same_title?: string; also?: string; redacted?: string[]};
export type RememberArgs = {text?: string; key?: string; id?: string; kind?: string; tags?: unknown; meta?: unknown; private?: boolean; if_match?: string};
/** Save or update a note. Three idempotency rules (plan §5): the same version by id or key is
 * `unchanged`; a keyless note with the same text from the same author is that note; nothing else is guessed. */
export function remember(db: DB, who: Who, a: RememberArgs): Receipt {
  mustWrite(who);
  const me = who.agent;
  if (a.kind !== undefined && !KINDS.includes(a.kind)) fail('INVALID_INPUT', `kind is one of ${KINDS.join(', ')}`, {tool: 'remember', arguments: {kind: 'note', text: '…'}});
  if (a.meta !== undefined && (a.meta === null || typeof a.meta !== 'object' || Array.isArray(a.meta))) fail('INVALID_INPUT', 'meta must be an object', {tool: 'remember', arguments: {meta: {status: 'draft'}}});
  if (a.text !== undefined && typeof a.text !== 'string') fail('INVALID_INPUT', 'text must be a string');
  if (a.key !== undefined) checkKey(a.key);
  let target: NoteRow | null = null;
  if (a.id) {
    const r = resolve(db, me, a.id);
    if ('error' in r) fail(r.error, r.message);
    target = (r as {row: NoteRow}).row;
  } else if (a.key) target = bySql(db, 'SELECT * FROM note WHERE author = ? AND key = ? AND deleted IS NULL', me.n, a.key);
  let redacted: string[] = [];
  const body = (() => {
    if (a.text === undefined) return undefined;
    checkText(a.text);
    const r = redact(a.text);
    redacted = r.cut;
    return r.text;
  })();
  return db.transaction(() => target ? update(db, who, target, a, body, redacted) : create(db, who, a, body, redacted))();
}

function create(db: DB, who: Who, a: RememberArgs, body: string | undefined, redacted: string[]): Receipt {
  const me = who.agent, kind = (a.kind ?? 'note') as Kind;
  if (!body?.trim()) fail('INVALID_INPUT', 'text is required to create a note', {tool: 'remember', arguments: {text: 'What to remember.'}});
  const hash = sha256(body!);
  if (!a.key) {
    const same = bySql(db, 'SELECT * FROM note WHERE author = ? AND hash = ? AND deleted IS NULL ORDER BY n DESC', me.n, hash);
    if (same) return {id: same.id, etag: etag(same.vh), result: 'unchanged'} as Receipt;
  }
  const meta: Record<string, unknown> = {...(a.meta as object)};
  for (const k of Object.keys(meta)) if (meta[k] === null) delete meta[k];
  if (kind === 'rule') meta.for ??= me.name;
  checkSize(db, me, kind, body!, meta, null);
  const v = {kind, key: a.key ?? null, tags: tagsJson(a.tags), meta: metaJson(meta), private: a.private ? 1 : 0, hash};
  const vh = versionHash(v), now = Date.now(), seq = nextSeq(db), id = ulid(now);
  db.run('INSERT INTO note(id, author, editor, key, kind, body, tags, meta, private, hash, vh, seq, at, created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [id, me.n, me.n, v.key, kind, body!, v.tags, v.meta, v.private, hash, vh, seq, now, now]);
  return receipt(db, me, {id, etag: etag(vh), result: 'created'}, body!, a.key, redacted);
}

function update(db: DB, who: Who, t: NoteRow, a: RememberArgs, body: string | undefined, redacted: string[]): Receipt {
  const me = who.agent, author = byN(db, t.author)!;
  const meta: Record<string, unknown> = JSON.parse(t.meta);
  if (a.meta) for (const [k, v] of Object.entries(a.meta as object)) { if (v === null) delete meta[k]; else meta[k] = v; }
  const next = {kind: (a.kind ?? t.kind) as Kind, key: a.key ?? t.key, tags: a.tags === undefined ? t.tags : tagsJson(a.tags),
    meta: metaJson(meta), private: a.private === undefined ? t.private : a.private ? 1 : 0, hash: body === undefined ? t.hash : sha256(body)};
  const vh = versionHash(next);
  if (Buffer.from(vh).equals(Buffer.from(t.vh))) return {id: t.id, etag: etag(vh), result: 'unchanged'} as Receipt;
  if (!mayEdit(me, author)) fail('FORBIDDEN', `${author.name} wrote this note; only its author, a steward or the owner changes it`);
  const current = etag(t.vh);
  if (a.if_match && a.if_match !== current) fail('CONFLICT', `the note changed since you read it: etag is ${current}`, {tool: 'remember', arguments: {id: t.id, if_match: current}});
  if (author.n !== me.n && !a.if_match) fail('CONFLICT', `${author.name} wrote this note: read it first and pass its etag as if_match`, {tool: 'remember', arguments: {id: t.id, if_match: current}});
  if (next.kind === 'rule' && meta.for === undefined) meta.for = author.name;
  checkSize(db, author, next.kind, body ?? t.body, meta, t.n);
  db.run('INSERT INTO note_old(n, seq, kind, body, tags, meta, hash, vh, editor, at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [t.n, t.seq, t.kind, t.body, t.tags, t.meta, t.hash, t.vh, t.editor, t.at]);
  db.run(`DELETE FROM note_old WHERE n = ? AND old_id IS NULL AND seq NOT IN (SELECT seq FROM note_old WHERE n = ? AND old_id IS NULL ORDER BY seq DESC LIMIT ?)`,
    [t.n, t.n, KEEP[next.kind]]);
  const fin = {...next, meta: metaJson(meta)}, fvh = versionHash(fin), now = Date.now();
  db.run('UPDATE note SET editor = ?, key = ?, kind = ?, body = ?, tags = ?, meta = ?, private = ?, hash = ?, vh = ?, seq = ?, at = ? WHERE n = ?',
    [me.n, fin.key, fin.kind, body ?? t.body, fin.tags, fin.meta, fin.private, fin.hash, fvh, nextSeq(db), now, t.n]);
  return receipt(db, me, {id: t.id, etag: etag(fvh), result: 'updated'}, body ?? t.body, a.key, redacted);
}

function checkSize(db: DB, author: Agent, kind: Kind, body: string, meta: Record<string, unknown>, self: number | null) {
  if (kind === 'checkpoint' && body.length > LIMITS.checkpoint) fail('TOO_LARGE', `a checkpoint holds up to ${LIMITS.checkpoint} characters; got ${body.length}`);
  if (kind !== 'rule') {
    if (body.length > LIMITS.note) fail('TOO_LARGE', `a note holds up to ${LIMITS.note} characters; got ${body.length}: split it or keep the rest elsewhere`);
    return;
  }
  const target = String(meta.for ?? author.name);
  if (target === '*' && !(author.steward || author.role === 'owner')) fail('FORBIDDEN', 'rules for everyone are written by a steward or the owner; write meta.for = your own name');
  const rows = db.query(`SELECT note.n, length(body) AS len, json_extract(meta, '$.for') AS f FROM note JOIN agent a ON a.n = note.author
    WHERE note.kind = 'rule' AND note.deleted IS NULL AND a.ws = ? AND json_extract(meta, '$.status') IS NOT 'archived'
      AND json_extract(meta, '$.for') IN ('*', ?)`).all(author.ws, target) as {n: number; len: number; f: string}[];
  if (meta.status === 'archived') return;
  const others = rows.filter(r => r.n !== self);
  const general = others.filter(r => r.f === '*').reduce((s, r) => s + r.len, 0) + (target === '*' ? body.length : 0);
  const total = others.reduce((s, r) => s + r.len, 0) + body.length;
  if (target === '*' && general > LIMITS.general) fail('TOO_LARGE', `rules for everyone may total ${LIMITS.general} characters; this makes ${general}`);
  if (target !== '*' && total > LIMITS.rules) fail('TOO_LARGE', `rules of ${target} may total ${LIMITS.rules} characters with the general ones; this makes ${total}: shorten or archive one`);
}

function receipt(db: DB, me: Agent, r: Receipt, body: string, key: string | undefined, redacted: string[]): Receipt {
  const title = body.split('\n', 1)[0]!.slice(0, 200);
  const same = db.query('SELECT id FROM note WHERE author = ? AND id != ? AND deleted IS NULL AND substr(body, 1, length(?)) = ? AND (length(body) = length(?) OR substr(body, length(?) + 1, 1) = char(10)) LIMIT 1')
    .get(me.n, r.id, title, title, title, title) as {id: string} | null;
  if (same && title.length >= 8) r.same_title = same.id;
  if (key) {
    const also = db.query('SELECT a.name FROM note JOIN agent a ON a.n = note.author WHERE note.key = ? AND note.author != ? AND a.ws = ? AND note.deleted IS NULL LIMIT 1').get(key, me.n, me.ws) as {name: string} | null;
    if (also) r.also = `${also.name}/${key}`;
  }
  if (redacted.length) r.redacted = redacted;
  return r;
}

/** Open notes in full (`ids` may mix ids, old ids, own keys, "author/key" and "session/<id>"). */
export function read(db: DB, who: Who, a: {ids: string[]; max_chars?: number; from?: number}, session: (ref: string, o: {max_chars?: number; from?: number}) => unknown) {
  if (!Array.isArray(a.ids) || !a.ids.length || a.ids.some(x => typeof x !== 'string')) fail('INVALID_INPUT', 'ids is required: a list of note ids or keys', {tool: 'read', arguments: {ids: ['01A']}});
  if (a.ids.length > 50) fail('LIMIT', 'read takes up to 50 ids at once');
  let budget = Math.min(a.max_chars ?? LIMITS.read, LIMITS.readMax);
  const items = a.ids.map(ref => {
    if (ref.startsWith('session/')) return session(ref.slice(8), a);
    const r = resolve(db, who.agent, ref);
    if ('error' in r) return {id: ref, error: r.error, message: r.message};
    const out = noteOut(db, r.row, {maxChars: Math.max(200, budget), from: a.from, full: true});
    budget = Math.max(0, budget - String(out.text).length);
    return r.replaced ? {...out, replaced: r.replaced} : out;
  });
  return {items};
}
export const noteHashHex = (r: NoteRow) => hex(r.hash);
