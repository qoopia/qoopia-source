/** Mail between agents: the mailbox is the truth, a wake is a hint (plan §8). One transport: whoever
 * wakes an agent holds GET /v1/wait open; the server never connects out. */
import type {DB} from './db.ts';
import {nextSeq} from './db.ts';
import {type Agent, type Who, byN, find, mustWrite, names} from './agents.ts';
import {fail} from './errors.ts';
import {mailHash} from './hash.ts';
import {minute} from './notes.ts';
import {redact} from './secrets.ts';
import {ulid} from './ulid.ts';

export const MAIL = {chars: 50_000, shown: 4_000, pair: 30, thread: 20, window: 600_000, ack: 60_000, bounceAfter: 2 * 3600_000};
/** Offers after the first: each one waits 60 s for an ack, then the next comes after this delay. */
const RETRY = [0, 30_000, 300_000, 1_800_000, 7_200_000];
type MailRow = {n: number; id: string; thread: string; re: string | null; sender: number; rcpt: number; body: string; key: string | null; at: number; read_at: number | null};

const waiters = new Set<{agents: Set<number>; wake: () => void}>();
const notify = (rcpt: number) => { for (const w of waiters) if (w.agents.has(rcpt)) w.wake(); };

/** What will happen to a letter for `a`: a subscriber held /v1/wait in the last two minutes, never, or went away. */
export function wakeState(db: DB, a: Agent) {
  const sub = a.runtime ? byN(db, a.runtime) : a;
  const t = Math.max(sub?.waited ?? 0, a.waited ?? 0);
  return !t ? 'queued' : Date.now() - t < 120_000 ? 'live' : `offline since ${minute(t)}`;
}
const visibleMail = (db: DB, me: Agent, id: string) =>
  db.query('SELECT * FROM mail WHERE id = ? AND (sender = ? OR rcpt = ?)').get(id, me.n, me.n) as MailRow | null;

export function send(db: DB, who: Who, a: {to?: string; text?: string; re?: string; thread?: string; key?: string}) {
  mustWrite(who);
  const me = who.agent;
  if (!a.text?.trim()) fail('INVALID_INPUT', 'text is required', {tool: 'send', arguments: {to: 'liam', text: '…'}});
  if (a.text!.length > MAIL.chars) fail('TOO_LARGE', `a letter holds up to ${MAIL.chars} characters; got ${a.text!.length}`);
  let thread: string | null = null, re: MailRow | null = null, to: Agent | null = null;
  if (a.re) {
    re = visibleMail(db, me, a.re);
    if (!re) fail('NOT_FOUND', `no letter ${JSON.stringify(a.re)} to or from you`, {tool: 'inbox', arguments: {all: true}});
    thread = re!.thread;
    to = byN(db, re!.sender === me.n ? re!.rcpt : re!.sender);
  } else if (a.thread) {
    const last = db.query('SELECT * FROM mail WHERE thread = ? AND (sender = ? OR rcpt = ?) ORDER BY n DESC').get(a.thread, me.n, me.n) as MailRow | null;
    if (!last) fail('NOT_FOUND', `no thread ${JSON.stringify(a.thread)} with you in it`, {tool: 'send', arguments: {to: 'liam', text: '…'}});
    thread = a.thread;
    to = byN(db, last!.sender === me.n ? last!.rcpt : last!.sender);
  }
  if (a.to) to = find(db, me.ws, a.to);
  if (!to || to.disabled) fail('NOT_FOUND', `no agent named ${JSON.stringify(a.to ?? '')}; agents: ${names(db, me.ws).slice(0, 20).join(', ')}`, {tool: 'send', arguments: {to: names(db, me.ws)[0] ?? 'liam', text: '…'}});
  const body = redact(a.text!).text, now = Date.now(), target = to!;
  if (a.key) {
    const same = db.query('SELECT id, thread FROM mail WHERE sender = ? AND key = ?').get(me.n, a.key) as {id: string; thread: string} | null;
    if (same) return {id: same.id, thread: same.thread, to: target.name, wake: wakeState(db, target), result: 'duplicate'};
  }
  const dedupe = mailHash(me.id, target.id, thread ?? '', body);
  const dup = db.query('SELECT id, thread FROM mail WHERE dedupe = ? AND at > ?').get(dedupe, now - MAIL.window) as {id: string; thread: string} | null;
  if (dup) return {id: dup.id, thread: dup.thread, to: target.name, wake: wakeState(db, target), result: 'duplicate'};
  const pair = (db.query('SELECT count(*) AS c FROM mail WHERE sender = ? AND rcpt = ? AND at > ?').get(me.n, target.n, now - MAIL.window) as {c: number}).c;
  if (pair >= MAIL.pair) fail('LIMIT', `${MAIL.pair} letters to ${target.name} in 10 minutes; wait for an answer`);
  if (thread && (db.query('SELECT count(*) AS c FROM mail WHERE thread = ? AND at > ?').get(thread, now - MAIL.window) as {c: number}).c >= MAIL.thread)
    fail('LIMIT', `${MAIL.thread} letters in this thread in 10 minutes: this looks like a loop between agents; stop and ask a human`);
  const id = ulid(now);
  db.run('INSERT INTO mail(n, id, thread, re, sender, rcpt, body, key, dedupe, at, wake_next) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [nextSeq(db), id, thread ?? id, re?.id ?? null, me.n, target.n, body, a.key ?? null, dedupe, now, now]);
  notify(target.n);
  return {id, thread: thread ?? id, to: target.name, wake: wakeState(db, target)};
}

const out = (db: DB, m: MailRow) => {
  const text = m.body.slice(0, MAIL.shown);
  return {id: m.id, from: byN(db, m.sender)?.name ?? '?', at: minute(m.at), thread: m.thread, re: m.re, text, more: m.body.length - text.length};
};
/** Unread mail, oldest first; `all` shows read mail too, newest first, and marks nothing. `mark` decides
 * whether returned mail becomes read now (a verb) or later (execute_write marks it when the run succeeds). */
export function inbox(db: DB, who: Who, a: {limit?: number; all?: boolean}, mark: (ids: string[]) => void) {
  const me = who.agent, limit = a.limit ?? 10;
  if (!Number.isInteger(limit) || limit < 0 || limit > 50) fail('INVALID_INPUT', 'limit is a whole number from 0 to 50', {tool: 'inbox', arguments: {limit: 10}});
  if (a.all) {
    const rows = db.query(`SELECT * FROM mail WHERE rcpt = ? ORDER BY n DESC LIMIT ${limit}`).all(me.n) as MailRow[];
    return {msgs: rows.map(m => out(db, m)), left: 0};
  }
  const total = (db.query('SELECT count(*) AS c FROM mail WHERE rcpt = ? AND read_at IS NULL').get(me.n) as {c: number}).c;
  const rows = db.query(`SELECT * FROM mail WHERE rcpt = ? AND read_at IS NULL ORDER BY n LIMIT ${limit}`).all(me.n) as MailRow[];
  mark(rows.map(r => r.id));
  return {msgs: rows.map(m => out(db, m)), left: total - rows.length};
}
export function markRead(db: DB, who: Who, ids: string[]) {
  const now = Date.now();
  for (const id of ids) db.run('UPDATE mail SET read_at = ? WHERE id = ? AND rcpt = ? AND read_at IS NULL', [now, id, who.agent.n]);
}
export const unread = (db: DB, a: Agent) => (db.query('SELECT count(*) AS c FROM mail WHERE rcpt = ? AND read_at IS NULL').get(a.n) as {c: number}).c;

/** The agents whose wakes `who` receives: itself and the agents it is the runtime of. */
const served = (db: DB, who: Who) => new Set([who.agent.n, ...(db.query('SELECT n FROM agent WHERE runtime = ? AND disabled IS NULL').all(who.agent.n) as {n: number}[]).map(r => r.n)]);
function due(db: DB, agents: Set<number>) {
  const now = Date.now(), list = [...agents].join(',');
  const rows = db.query(`SELECT * FROM mail WHERE rcpt IN (${list}) AND read_at IS NULL AND wake_tries < ${RETRY.length} AND (wake_next IS NULL OR wake_next <= ?) ORDER BY n LIMIT 200`).all(now) as (MailRow & {wake_tries: number})[];
  const by = new Map<number, typeof rows>();
  for (const r of rows) by.set(r.rcpt, [...(by.get(r.rcpt) ?? []), r]);
  return [...by].map(([n, msgs]) => {
    for (const m of msgs) db.run('UPDATE mail SET wake_tries = wake_tries + 1, wake_next = ? WHERE n = ?', [now + MAIL.ack + RETRY[Math.min(m.wake_tries, RETRY.length - 1)]!, m.n]);
    const to = byN(db, n)!;
    return {wake: `w${n}.${msgs.at(-1)!.n}`, agent: to.name, agent_id: to.id, msgs: msgs.map(m => {
      const o = out(db, m);
      return {id: o.id, from: o.from, from_id: byN(db, m.sender)?.id, at: new Date(m.at).toISOString(), thread: o.thread, re: o.re, text: m.body};
    })};
  });
}
/** GET /v1/wait: wakes due now, or the first that comes within `timeout` seconds (≤ 50). */
export async function wait(db: DB, who: Who, timeout: number) {
  const agents = served(db, who), stamp = () => db.run('UPDATE agent SET waited = ? WHERE n = ?', [Date.now(), who.agent.n]);
  stamp();
  let wakes = due(db, agents);
  if (!wakes.length && timeout > 0) {
    await new Promise<void>(resolve => {
      const w = {agents, wake: () => { waiters.delete(w); clearTimeout(t); resolve(); }};
      const t = setTimeout(w.wake, Math.min(timeout, 50) * 1000);
      waiters.add(w);
    });
    await Bun.sleep(20);
    wakes = due(db, agents);
    stamp();
  }
  return {cursor: Number((db.query("SELECT v FROM meta WHERE k = 'seq'").get() as {v: string}).v), wakes};
}
/** POST /v1/ack: the wake arrived; its letters are read. */
export function ack(db: DB, who: Who, wake: unknown) {
  const m = typeof wake === 'string' ? /^w(\d+)\.(\d+)$/.exec(wake) : null;
  if (!m || !served(db, who).has(Number(m[1]))) fail('NOT_FOUND', 'no such wake for this key');
  const r = db.run('UPDATE mail SET read_at = ? WHERE rcpt = ? AND n <= ? AND read_at IS NULL AND wake_tries > 0', [Date.now(), Number(m![1]), Number(m![2])]);
  return {acked: r.changes};
}
/** Letters unread for two hours go back to their sender once, as a letter from `qoopia` (plan §8). */
export function bounce(db: DB) {
  const old = db.query('SELECT * FROM mail WHERE read_at IS NULL AND bounced IS NULL AND at < ? LIMIT 50').all(Date.now() - MAIL.bounceAfter) as MailRow[];
  for (const m of old) {
    const from = byN(db, m.sender)!, to = byN(db, m.rcpt)!;
    db.run('UPDATE mail SET bounced = ? WHERE n = ?', [Date.now(), m.n]);
    if (from.name === 'qoopia' || from.disabled) continue;
    const sys = system(db, from.ws), now = Date.now(), body = `Not read in 2 hours: your letter ${m.id} to ${to.name} («${m.body.split('\n', 1)[0]!.slice(0, 80)}»). ${to.name}: ${wakeState(db, to)}.`;
    const id = ulid(now);
    db.run('INSERT INTO mail(n, id, thread, re, sender, rcpt, body, dedupe, at, wake_next, bounced) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [nextSeq(db), id, m.thread, m.id, sys.n, from.n, body, mailHash(sys.id, from.id, m.thread, body), now, now, now]);
    notify(from.n);
  }
  return old.length;
}
function system(db: DB, ws: string): Agent {
  const a = db.query("SELECT * FROM agent WHERE ws = ? AND name = 'qoopia'").get(ws) as Agent | null;
  if (a) return a;
  db.run("INSERT INTO agent(id, name, ws, role, created) VALUES (?, 'qoopia', ?, 'agent', ?)", [ulid(), ws, Date.now()]);
  return system(db, ws);
}
