/** The owner's dashboard: /status on the private listener only (the home network), always on with the server.
 * Overview, agent conversations (every letter in full), agents, memory, sessions, connections, devices. A phone or
 * another computer joins with a one-time code (ten minutes, one use) and becomes its own owner device; its key
 * lives in an HttpOnly SameSite=Strict cookie scoped to /status that no other route accepts. Actions are
 * same-origin POSTs through the same owner operations as the CLI. Look and feel: status-ui.ts. */
import {adminOp, status} from './admin.ts';
import {addAgent, byKey, byN, type Agent, type Who} from './agents.ts';
import type {DB} from './db.ts';
import {fail, QError} from './errors.ts';
import {VISIBLE_SQL, visParams} from './notes.ts';
import {pendingList} from './oauth.ts';
import {recall} from './search.ts';
import {sessions} from './turns.ts';
import {VERSION} from './version.ts';
import {action, avatar, count, esc, first, FONT_FILE, joinPage, layout, q, time, type Nav} from './status-ui.ts';

const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', TTL = 600_000, COOKIE = 'qk', DAY = 86_400_000;
const codes = new Map<string, number>();
let misses = 0;
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A one-time code for a new device: eight characters without look-alikes, valid ten minutes. */
export function pairCode() {
  const now = Date.now();
  for (const [c, until] of codes) if (until < now) codes.delete(c);
  if (codes.size >= 5) fail('BUSY', 'five codes are waiting already; use one or wait ten minutes');
  const code = [...crypto.getRandomValues(new Uint8Array(8))].map(b => ABC[b % ABC.length]).join('');
  codes.set(code, now + TTL);
  misses = 0;
  return {code: code.slice(0, 4) + '-' + code.slice(4), until: new Date(now + TTL).toISOString(), open: '/status on the private address'};
}
/** Uses a code; with no device yet, makes one named after the browser. Twenty wrong codes in a row void all. */
function redeem(db: DB, given: string, ua: string, known: boolean): string | 'known' | null {
  const code = norm(given), until = codes.get(code);
  if (!until || until < Date.now()) { if (++misses >= 20) codes.clear(); return null; }
  codes.delete(code);
  if (known) return 'known';
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : 'Browser';
  const base = `${kind} ${new Date().toISOString().slice(0, 10)}`, taken = (n: string) => !!db.query('SELECT 1 FROM agent WHERE name = ? COLLATE NOCASE').get(n);
  let name = base;
  for (let i = 2; taken(name); i++) name = `${base} ${i}`;
  return addAgent(db, {name, role: 'owner'}).key;
}

// ---- data --------------------------------------------------------------------------------------------------
type Letter = {n: number; id: string; thread: string; sender: number; rcpt: number; body: string; at: number; read_at: number | null; wake_tries: number; bounced: number | null};
type Pair = {a: number; b: number; last: number; c: number};
type Page = {title: string; body: string; trail?: [string, string][]; live?: boolean};
const nameOf = (db: DB, n: number) => byN(db, n)?.name ?? 'Unknown agent';
const read = (who: Agent): Who => ({agent: who, via: 'http', auth: 'key', scope: 'read', keyId: null});
const tally = (db: DB, sql: string, ...p: number[]) => new Map((db.query(sql).all(...p) as {k: number; c: number}[]).map(r => [r.k, r.c]));
const DEVICE = /^(iPhone|iPad|Mac|Android|Browser) \d{4}-\d{2}-\d{2}/;
/** Conversations as pairs of agents, the latest first; with words, only pairs whose letters or names hold them, and
 * `last` is then the latest letter that matched, so the row shows why it was found. */
function pairs(db: DB, agent: number | null, before: number, limit: number, words = '') {
  const like = '%' + words.replace(/[\\%_]/g, c => '\\' + c) + '%';
  return db.query(`SELECT min(sender, rcpt) AS a, max(sender, rcpt) AS b, max(n) AS last, count(*) AS c FROM mail
    WHERE (?1 = 0 OR sender = ?1 OR rcpt = ?1) AND (?4 = '' OR body LIKE ?5 ESCAPE '\\' OR sender IN (SELECT n FROM agent WHERE name LIKE ?5 ESCAPE '\\')
      OR rcpt IN (SELECT n FROM agent WHERE name LIKE ?5 ESCAPE '\\'))
    GROUP BY 1, 2 HAVING max(n) < ?2 ORDER BY last DESC LIMIT ?3`).all(agent ?? 0, before, limit, words, like) as Pair[];
}
const pairKey = (db: DB, p: {a: number; b: number}) => `${byN(db, p.a)?.id}~${byN(db, p.b)?.id}`;
function pairRow(db: DB, p: Pair) {
  const m = db.query('SELECT * FROM mail WHERE n = ?').get(p.last) as Letter, a = nameOf(db, p.a), b = nameOf(db, p.b);
  return `<a class="row" href="${q({view: 'agentcomm', pair: pairKey(db, p)})}"><span class="pair">${avatar(a)}${avatar(b)}</span>
<div><div class="t">${esc(a)} and ${esc(b)}</div><div class="d"><span class="faint">${esc(nameOf(db, m.sender))}:</span> ${esc(first(m.body, 140))}</div></div>
<div class="r">${time(m.at)}</div></a>`;
}
const roleWords = (a: Agent) => a.role === 'owner' ? 'Owner' : a.steward ? 'Steward' : a.role === 'runtime' ? 'Runtime' : a.role === 'operator' ? 'Operator' : 'Agent';
const agentLine = (db: DB, a: Agent) => [roleWords(a), a.ws !== 'main' ? `space ${a.ws}` : '', a.runtime ? `woken by ${nameOf(db, a.runtime)}` : ''].filter(Boolean).join(' · ');
function agentsOrdered(db: DB) {
  return (db.query('SELECT * FROM agent WHERE disabled IS NULL').all() as Agent[])
    .sort((x, y) => (x.role === 'owner' ? 0 : x.steward ? 1 : 2) - (y.role === 'owner' ? 0 : y.steward ? 1 : 2) || (y.seen ?? 0) - (x.seen ?? 0));
}

// ---- views -------------------------------------------------------------------------------------------------
/** A waiting connection: who asks, where it returns, as whom it will act; approving needs the code from its request page. */
const pendingRow = (p: ReturnType<typeof pendingList>[number]) => `<div class="row"><span class="av">${esc(p.client.slice(0, 1).toUpperCase())}</span><div><div class="t">${esc(p.client)} wants to connect</div>
<div class="m">Returns to ${esc(p.redirect_uri)}</div><div class="m">Acts as ${esc(p.acts_as)} · Access: ${esc(p.scope)}</div></div>
<form method="post" action="/status" class="btns"><input type="hidden" name="op" value="oauth.approve"><input class="field" name="code" placeholder="Code from its page" aria-label="Code from the connection page" maxlength="9" autocomplete="off" required><button class="btn primary">Approve</button></form></div>`;
function overview(db: DB, me: Agent): Page {
  const now = Date.now(), s = status(db) as {notes: number; turns: number; file_mb: number; rss_mb: number; calls_7d: {op: string; calls: number; failed: number}[]};
  const active = (db.query("SELECT count(*) AS c FROM agent WHERE disabled IS NULL AND role != 'owner' AND seen > ?").get(now - DAY) as {c: number}).c;
  const today = (db.query('SELECT count(*) AS c FROM mail WHERE at > ?').get(now - DAY) as {c: number}).c;
  const talks = (db.query('SELECT count(DISTINCT min(sender, rcpt) || \'-\' || max(sender, rcpt)) AS c FROM mail WHERE at > ?').get(now - DAY) as {c: number}).c;
  const pending = pendingList(db, me.ws), proposals = db.query(`SELECT note.id, note.body, note.at FROM note WHERE note.deleted IS NULL AND note.tags LIKE '%"proposal"%'
    AND json_extract(meta, '$.status') = 'pending' ORDER BY note.at DESC LIMIT 5`).all() as {id: string; body: string; at: number}[];
  const agents = agentsOrdered(db).filter(a => a.role !== 'owner' && a.role !== 'runtime' && !DEVICE.test(a.name)).slice(0, 7);
  const waiting = pending.length + proposals.length ? `<section class="gap"><h2>Waiting for you</h2><div class="rows">
${pending.map(pendingRow).join('')}
${proposals.map(p => `<a class="row" href="${q({view: 'memory', note: p.id})}"><span class="av">P</span><div><div class="t plain">${esc(first(p.body, 120))}</div><div class="m">Proposal waiting for your decision</div></div><div class="r">${time(p.at)}</div></a>`).join('')}</div></section>` : '';
  return {title: 'Overview', live: true, body: `<div class="head"><div><h1>Overview</h1><p class="sub">Your agents, their letters and your memory.</p></div></div>
<div class="stats"><div class="stat"><span>Active agents, 24 h</span><b>${active}</b></div><div class="stat"><span>Letters, 24 h</span><b>${count(today)}</b></div>
<div class="stat"><span>Conversations, 24 h</span><b>${count(talks)}</b></div><div class="stat"><span>Notes</span><b>${count(s.notes)}</b></div></div>
${waiting}<div class="cols"><section><h2>Conversations <a href="${q({view: 'agentcomm'})}">View all</a></h2><div class="rows">${pairs(db, null, Number.MAX_SAFE_INTEGER, 8).map(p => pairRow(db, p)).join('') || '<p class="empty">No letters yet.</p>'}</div></section>
<section><h2>Agents <a href="${q({view: 'agents'})}">View all</a></h2><div class="rows">${agents.map(a => `<a class="row" href="${q({view: 'agents', agent: a.name})}">${avatar(a.name)}<div><div class="t">${esc(a.name)}</div><div class="m">${esc(agentLine(db, a))}</div></div>
<div class="r">${time(a.seen)}</div></a>`).join('')}</div></section></div>
<section class="gap"><details><summary>System · Qoopia ${VERSION}</summary><div class="cols tight"><table class="table"><tr><th>Calls, 7 days</th><th class="n">Calls</th><th class="n">Failed</th></tr>
${s.calls_7d.map(r => `<tr><td>${esc(r.op)}</td><td class="n">${count(r.calls)}</td><td class="n${r.failed ? ' bad' : ' faint'}">${r.failed || '0'}</td></tr>`).join('')}</table>
<table class="table"><tr><th>Installation</th><th class="n"></th></tr><tr><td>Memory file</td><td class="n">${s.file_mb} MB</td></tr><tr><td>Server memory</td><td class="n">${s.rss_mb} MB</td></tr><tr><td>Session turns kept, 30 days</td><td class="n">${count(s.turns)}</td></tr></table></div></details></section>`};
}
function agentcomm(db: DB, p: URLSearchParams): Page {
  const [ia, ib] = (p.get('pair') ?? '').split('~'), find = (id?: string) => id ? db.query('SELECT * FROM agent WHERE id = ?').get(id) as Agent | null : null, A = find(ia), B = find(ib);
  if (A && B) {
    const before = Number(p.get('before')) || Number.MAX_SAFE_INTEGER, total = (db.query('SELECT count(*) AS c FROM mail WHERE (sender = ?1 AND rcpt = ?2) OR (sender = ?2 AND rcpt = ?1)').get(A.n, B.n) as {c: number}).c;
    const rows = db.query('SELECT * FROM mail WHERE ((sender = ?1 AND rcpt = ?2) OR (sender = ?2 AND rcpt = ?1)) AND n < ?3 ORDER BY n DESC LIMIT 100').all(A.n, B.n, before) as Letter[];
    const earlier = rows.length === 100 ? `<a class="btn" href="${q({view: 'agentcomm', pair: `${A.id}~${B.id}`, before: rows.at(-1)!.n})}">Show earlier letters</a>` : '';
    const msg = (m: Letter) => `<div class="msg ${m.sender === A.n ? 'l' : 'r'}" id="${esc(m.id)}"><div class="by"><b>${esc(nameOf(db, m.sender))}</b>${time(m.at)}</div><div class="bub">${esc(m.body)}</div></div>`;
    return {title: `${A.name} and ${B.name}`, trail: [[q({view: 'agentcomm'}), 'Conversations']],
      body: `<div class="head"><div><h1>${esc(A.name)} and ${esc(B.name)}</h1><p class="sub">${count(total)} ${total === 1 ? 'letter' : 'letters'} between them, the latest first. <a class="more-link" href="${q({view: 'agentcomm', pair: `${A.id}~${B.id}`})}">Refresh</a></p></div>
<div class="chips">${[A, B].map(x => `<a class="chip person" href="${q({view: 'agents', agent: x.name})}">${avatar(x.name)}${esc(x.name)}</a>`).join('')}</div></div>
<div class="thread">${rows.map(msg).join('') || '<p class="empty">No letters.</p>'}${earlier ? `<div class="end">${earlier}</div>` : ''}</div>`};
  }
  const who = p.get('agent') ? db.query('SELECT * FROM agent WHERE name = ? COLLATE NOCASE AND disabled IS NULL').get(p.get('agent')!) as Agent | null : null;
  const words = (p.get('q') ?? '').trim().slice(0, 200);
  const list = pairs(db, who?.n ?? null, Number(p.get('before')) || Number.MAX_SAFE_INTEGER, 50, words);
  const busy = db.query('SELECT a.name FROM mail JOIN agent a ON a.n = mail.sender WHERE mail.at > ? AND a.disabled IS NULL GROUP BY a.n ORDER BY count(*) DESC LIMIT 8').all(Date.now() - 7 * DAY) as {name: string}[];
  const older = list.length === 50 ? `<p class="gap-s"><a class="more-link" href="${q({view: 'agentcomm', agent: who?.name, q: words || undefined, before: list.at(-1)!.last})}">Show older conversations</a></p>` : '';
  const chip = (name: string | null, label: string) => `<a class="chip" href="${q({view: 'agentcomm', agent: name ?? undefined, q: words || undefined})}"${(who?.name ?? null) === name ? ' aria-current="true"' : ''}>${esc(label)}</a>`;
  return {title: 'Conversations', live: !p.get('before') && !words, body: `<div class="head"><div><h1>Conversations</h1><p class="sub">${words ? `Conversations with “${esc(words)}”, the latest first.` : 'Every letter between your agents, the latest conversation first.'}</p></div></div>
<form class="search" method="get" action="/status" role="search"><input type="hidden" name="view" value="agentcomm">${who ? `<input type="hidden" name="agent" value="${esc(who.name)}">` : ''}<input class="field" type="search" name="q" value="${esc(words)}" placeholder="Find by agent or words in letters" aria-label="Find a conversation"><button class="btn">Find</button></form>
<nav class="chips" aria-label="Filter by agent">${chip(null, 'All agents')}${busy.map(b => chip(b.name, b.name)).join('')}${who && !busy.some(b => b.name === who.name) ? chip(who.name, who.name) : ''}</nav>
<div class="rows">${list.map(x => pairRow(db, x)).join('') || `<p class="empty">${words ? 'Nothing found. Try other words or another agent.' : 'No letters yet.'}</p>`}</div>${older}`};
}
function agentsList(db: DB): Page {
  const now = Date.now(), sent = tally(db, 'SELECT sender AS k, count(*) AS c FROM mail WHERE at > ? GROUP BY sender', now - 7 * DAY);
  const notes = tally(db, 'SELECT author AS k, count(*) AS c FROM note WHERE deleted IS NULL GROUP BY author'), sess = tally(db, 'SELECT agent AS k, count(DISTINCT session) AS c FROM turn WHERE at > ? GROUP BY agent', now - 30 * DAY);
  const list = agentsOrdered(db).filter(a => !DEVICE.test(a.name));
  const cell = (n: number | undefined, cls = '') => `<td class="n${cls}">${n ? count(n) : ''}</td>`;
  return {title: 'Agents', body: `<div class="head"><div><h1>Agents</h1><p class="sub">${list.length} agents, the most recently active first.</p></div>
<details class="add"><summary class="btn primary">Add agent</summary><form method="post" action="/status" class="btns"><input type="hidden" name="op" value="agent.add"><input class="field" name="name" placeholder="Agent name" aria-label="Agent name" maxlength="63" required><button class="btn primary">Create agent</button></form></details></div>
<table class="table"><tr><th>Agent</th><th class="hide">Last active</th><th class="n">Letters, 7 d</th><th class="n hide">Notes</th><th class="n hide">Sessions, 30 d</th></tr>
${list.map(a => `<tr><td><a class="who" href="${q({view: 'agents', agent: a.name})}">${avatar(a.name)}<div class="clip"><div class="t">${esc(a.name)}</div><div class="faint small">${esc(agentLine(db, a))}</div></div></a></td>
<td class="hide faint">${time(a.seen)}</td>${cell(sent.get(a.n))}${cell(notes.get(a.n), ' hide')}${cell(sess.get(a.n), ' hide')}</tr>`).join('')}</table>`};
}
const noteRow = (n: {id: string; kind: string; key?: string | null; body?: string; text?: string; by?: string; at: number | string}) => {
  const text = n.body ?? n.text ?? '', title = n.key ?? first(text, 90);
  return `<a class="row" href="${q({view: 'memory', note: n.id})}"><span class="av" aria-hidden="true">${n.kind === 'rule' ? 'R' : n.kind === 'checkpoint' ? 'C' : 'N'}</span>
<div><div class="t plain">${esc(title)}</div><div class="m">${esc(first(n.key ? text : text.slice(title.length), 150) || (n.kind === 'rule' ? 'Rule' : n.kind === 'checkpoint' ? 'Checkpoint' : 'Note'))}</div></div>
<div class="r">${typeof n.at === 'number' ? time(n.at) : esc(n.at)}${n.by ? `<span>${esc(n.by)}</span>` : ''}</div></a>`;
};
type SessionHit = {id: string; by: string; at: string; turns?: number; project?: string};
function sessionRows(db: DB, me: Agent, only?: string) {
  return (sessions(db, read(me), {limit: 50, since: 0}).hits as SessionHit[]).filter(h => !only || h.by === only).map(h => `<a class="row" href="${q({view: 'sessions', session: h.id.slice(8)})}">${avatar(h.by)}
<div><div class="t">${esc(h.by)}</div><div class="m">${esc(h.project ?? 'No project')} · ${h.turns ?? 0} turns</div></div><div class="r">${esc(h.at)}</div></a>`).join('');
}
function agentPage(db: DB, me: Agent, a: Agent, p: URLSearchParams): Page {
  const tab = p.get('tab') ?? 'conversations', t = (k: string, label: string) => `<a href="${q({view: 'agents', agent: a.name, tab: k})}"${tab === k ? ' aria-current="page"' : ''}>${label}</a>`;
  let body: string;
  if (tab === 'notes') {
    const rows = db.query(`SELECT note.id, note.kind, note.key, note.body, note.at FROM note JOIN agent a ON a.n = note.author WHERE note.author = $author AND ${VISIBLE_SQL} ORDER BY note.at DESC LIMIT 60`)
      .all({...visParams(me), author: a.n} as never) as {id: string; kind: string; key: string | null; body: string; at: number}[];
    body = rows.map(n => noteRow(n)).join('') || '<p class="empty">No notes.</p>';
  } else if (tab === 'sessions') body = sessionRows(db, me, a.name) || '<p class="empty">No sessions in the last 30 days.</p>';
  else body = pairs(db, a.n, Number.MAX_SAFE_INTEGER, 50).map(x => pairRow(db, x)).join('') || '<p class="empty">No letters.</p>';
  return {title: a.name, trail: [[q({view: 'agents'}), 'Agents']], body: `<div class="head"><div class="who big">${avatar(a.name)}<div><h1>${esc(a.name)}</h1>
<p class="sub">${esc(agentLine(db, a))} · since ${time(a.created)} · last active ${time(a.seen)}</p></div></div>
${a.role === 'owner' ? '' : `<div class="btns">${action('agent.rotate', 'Issue new key', {name: a.name}, {confirm: `Give ${a.name} a new key? The old key keeps working for 24 hours.`})}${action('agent.disable', 'Disable agent', {name: a.name}, {kind: 'danger', confirm: `Disable ${a.name}? It loses access at once.`})}</div>`}</div>
<nav class="tabs" aria-label="${esc(a.name)}">${t('conversations', 'Conversations')}${t('notes', 'Notes')}${t('sessions', 'Sessions')}</nav><div class="rows">${body}</div>`};
}
async function memory(db: DB, me: Agent, p: URLSearchParams): Promise<Page> {
  const trail: [string, string][] = [[q({view: 'memory'}), 'Memory']];
  if (p.get('note')) {
    const r = db.query(`SELECT note.*, a.name AS by FROM note JOIN agent a ON a.n = note.author WHERE note.id = $id AND ${VISIBLE_SQL}`).get({...visParams(me), id: p.get('note')!} as never) as
      ({id: string; kind: string; key: string | null; body: string; tags: string; at: number; by: string} | null);
    if (!r) return {title: 'Note', trail, body: '<p class="empty">This note is not there, or not visible to you.</p>'};
    const tags = JSON.parse(r.tags) as string[];
    return {title: r.key ?? first(r.body, 60), trail, body: `<div class="head"><div><h1>${esc(r.key ?? first(r.body, 80))}</h1>
<p class="sub">${r.kind === 'rule' ? 'Rule' : r.kind === 'checkpoint' ? 'Checkpoint' : 'Note'} by <a href="${q({view: 'agents', agent: r.by})}">${esc(r.by)}</a> · updated ${time(r.at)} · <span class="num">${esc(r.id)}</span></p></div></div>
${tags.length ? `<div class="chips">${tags.map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div>` : ''}<div class="prose">${esc(r.body)}</div>`};
  }
  const kind = ['note', 'rule', 'checkpoint'].includes(p.get('kind') ?? '') ? p.get('kind')! : 'any', text = (p.get('q') ?? '').trim().slice(0, 300);
  const res = await recall(db, read(me), {query: text || undefined, kind, limit: 40}) as {hits: {id: string; kind: string; by?: string; at?: string; key?: string; text?: string}[]};
  const chip = (k: string, label: string) => `<a class="chip" href="${q({view: 'memory', kind: k === 'any' ? undefined : k, q: text || undefined})}"${kind === k ? ' aria-current="true"' : ''}>${label}</a>`;
  return {title: 'Memory', body: `<div class="head"><div><h1>Memory</h1><p class="sub">${text ? `Results for “${esc(text)}”.` : 'The latest notes, rules and checkpoints.'}</p></div></div>
<form class="search" method="get" action="/status" role="search"><input type="hidden" name="view" value="memory">${kind !== 'any' ? `<input type="hidden" name="kind" value="${kind}">` : ''}<input class="field" type="search" name="q" value="${esc(text)}" placeholder="Search memory" aria-label="Search memory"><button class="btn">Search</button></form>
<nav class="chips" aria-label="Kind">${chip('any', 'Everything')}${chip('note', 'Notes')}${chip('rule', 'Rules')}${chip('checkpoint', 'Checkpoints')}</nav>
<div class="rows">${res.hits.map(h => noteRow({id: h.id, kind: h.kind, key: h.key, text: h.text, by: h.by, at: (db.query('SELECT at FROM note WHERE id = ?').get(h.id) as {at: number} | null)?.at ?? h.at ?? ''})).join('') || '<p class="empty">Nothing found. Try other words.</p>'}</div>`};
}
function sessionsView(db: DB, me: Agent, p: URLSearchParams): Page {
  if (p.get('session')) {
    const rows = db.query('SELECT turn.role, turn.body, turn.at, a.name FROM turn JOIN agent a ON a.n = turn.agent WHERE session = ? ORDER BY turn.at DESC, turn.n DESC LIMIT 500').all(p.get('session')!) as {role: string; body: string; at: number; name: string}[];
    return {title: rows[0] ? `Session of ${rows[0].name}` : 'Session', trail: [[q({view: 'sessions'}), 'Sessions']], body: `<div class="head"><div><h1>${esc(rows[0]?.name ?? 'Session')}</h1><p class="sub">${rows.length} turns, the latest first · <span class="num">${esc(p.get('session'))}</span></p></div></div>
<div class="thread">${rows.map(t => `<div class="msg ${t.role === 'user' ? 'r' : 'l'}"><div class="by"><b>${t.role === 'user' ? 'Person' : esc(t.name)}</b>${time(t.at)}</div><div class="bub">${esc(t.body)}</div></div>`).join('') || '<p class="empty">No turns.</p>'}</div>`};
  }
  return {title: 'Sessions', body: `<div class="head"><div><h1>Sessions</h1><p class="sub">What was said in your agents’ sessions, kept for 30 days.</p></div></div><div class="rows">${sessionRows(db, me) || '<p class="empty">No sessions in the last 30 days.</p>'}</div>`};
}
function connections(db: DB, me: Agent): Page {
  const pending = pendingList(db, me.ws);
  const clients = db.query(`SELECT c.id, c.name, c.approved, (SELECT count(*) FROM oauth_token t WHERE t.client = c.id AND t.kind = 'refresh' AND t.revoked IS NULL AND t.expires > ?) AS live,
    (SELECT group_concat(DISTINCT a.name) FROM oauth_token t JOIN agent a ON a.n = t.agent WHERE t.client = c.id) AS agents FROM oauth_client c WHERE c.approved IS NOT NULL ORDER BY c.created DESC`).all(Date.now()) as
    {id: string; name: string; approved: number; live: number; agents: string | null}[];
  return {title: 'Connections', body: `<div class="head"><div><h1>Connections</h1><p class="sub">Apps such as ChatGPT and Claude that reach your memory with your approval.</p></div></div>
<section><h2>Waiting for approval</h2><div class="rows">${pending.map(pendingRow).join('') || '<p class="empty">Nothing is waiting.</p>'}</div></section>
<section><h2>Connected apps</h2><table class="table"><tr><th>App</th><th class="hide">Acts as</th><th class="n">Approved</th></tr>
${clients.map(c => `<tr><td><div class="who">${avatar(c.name)}<div><div class="t">${esc(c.name)}</div><div class="small">${c.live ? '<span class="ok">Connected</span>' : '<span class="faint">Signed out</span>'}</div></div></div></td><td class="hide">${esc(c.agents ?? '')}</td><td class="n faint">${time(c.approved)}</td></tr>`).join('') || '<tr><td colspan="3" class="faint">No apps yet.</td></tr>'}</table></section>`};
}
function devices(db: DB, me: Agent, code?: {code: string; until: string}): Page {
  const rows = db.query("SELECT * FROM agent WHERE role = 'owner' AND disabled IS NULL ORDER BY seen DESC").all() as Agent[];
  return {title: 'Devices', body: `<div class="head"><div><h1>Devices</h1><p class="sub">Phones, computers and owner keys that can open this dashboard.</p></div>${code ? '' : action('device.pair', 'Add device', {}, {kind: 'primary'})}</div>
${code ? `<div class="panel gap-b"><b>Sign in on the new device</b><p class="faint">On the phone or computer, in your home network, open <b class="num" data-here>this dashboard’s address</b> and enter the code. It works once, until ${time(Date.parse(code.until))}.</p>
<div class="code">${esc(code.code)}</div><p class="faint">On iPhone, then choose Share and Add to Home Screen.</p></div>` : ''}
<table class="table"><tr><th>Device or key</th><th class="hide">Added</th><th>Last active</th><th></th></tr>${rows.map(a => `<tr><td><div class="who">${avatar(a.name)}<div><div class="t">${esc(a.name)}</div>${a.n === me.n ? '<div class="ok small">This device</div>' : ''}</div></div></td>
<td class="hide faint">${time(a.created)}</td><td class="faint">${time(a.seen)}</td><td class="n">${a.n === me.n ? '' : action('agent.disable', 'Remove', {name: a.name}, {kind: 'danger', confirm: `Remove ${a.name}? It will need a new code to sign in again.`})}</td></tr>`).join('')}</table>`};
}
const more = (): Page => ({title: 'More', body: `<div class="head"><div><h1>More</h1></div></div><div class="rows">
<a class="row" href="${q({view: 'sessions'})}"><span class="av">S</span><div><div class="t">Sessions</div><div class="m">What was said in your agents’ sessions</div></div><span></span></a>
<a class="row" href="${q({view: 'connections'})}"><span class="av">C</span><div><div class="t">Connections</div><div class="m">ChatGPT, Claude and other apps</div></div><span></span></a>
<a class="row" href="${q({view: 'devices'})}"><span class="av">D</span><div><div class="t">Devices</div><div class="m">Phones and computers with access</div></div><span></span></a></div><p class="faint gap-s">Qoopia ${VERSION}</p>`});

/** GET and POST /status: the code to join, the dashboard, its actions, and the font. */
export async function statusRoute(db: DB, req: Request, url: URL, bearer: Who | null, body: () => Promise<Record<string, string>>): Promise<Response> {
  if (url.pathname === '/status/manrope.woff2') return new Response(Bun.file(FONT_FILE), {headers: {'content-type': 'font/woff2', 'cache-control': 'public, max-age=31536000, immutable'}});
  const p = url.searchParams, https = url.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
  const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1];
  const me = bearer?.agent ?? (cookie ? byKey(db, cookie) : null);
  if (req.method === 'GET' && p.has('code')) {
    const r = redeem(db, p.get('code') ?? '', req.headers.get('user-agent') ?? '', me?.role === 'owner');
    if (!r && me?.role === 'owner') return new Response(null, {status: 303, headers: {location: '/status', 'cache-control': 'no-store'}});
    if (!r) return joinPage('This code is wrong or has expired. Make a new one in Devices, Add device.', 403);
    return new Response(null, {status: 303, headers: {location: '/status', 'cache-control': 'no-store',
      ...(r === 'known' ? {} : {'set-cookie': `${COOKIE}=${r}; Path=/status; Max-Age=34560000; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`})}});
  }
  if (!me) return joinPage('', 401);
  if (me.role !== 'owner') return joinPage('This dashboard is for the owner of the installation.', 403);
  const nav = (view: string): Nav => ({view, pending: pendingList(db, me.ws).length, device: me.name, host: `Qoopia ${VERSION}`});
  if (req.method === 'POST') {
    const origin = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host;
    if (!bearer && (!origin || new URL(origin).host !== host)) return layout({...nav('overview'), title: 'Refused', body: '<p class="notice bad">Refused: the request did not come from this dashboard.</p>', status: 403});
    const f = await body(), op = String(f.op ?? '');
    if (!['agent.add', 'agent.rotate', 'agent.disable', 'oauth.approve', 'device.pair'].includes(op)) return layout({...nav('overview'), title: 'Unknown action', body: '<p class="notice bad">This action is not available here.</p>', status: 400});
    try {
      const r = await adminOp(db, {agent: me, via: 'http', auth: 'key', scope: 'write', keyId: null}, op === 'agent.add' ? {op, name: f.name, role: 'agent'} : {op, name: f.name, code: f.code}) as {key?: string; agent?: string};
      if (op === 'device.pair') return layout({...nav('devices'), ...devices(db, me, r as unknown as {code: string; until: string})});
      const back = op === 'oauth.approve' ? 'connections' : 'agents';
      const done = r.key ? `<div class="panel"><b>${op === 'agent.add' ? 'Agent created' : 'New key issued'}: ${esc(f.name)}</b><p class="faint">Copy the key now; it is shown only once.</p><div class="key">${esc(r.key)}</div></div>`
        : `<p class="notice">${op === 'oauth.approve' ? `Connection approved${r.agent ? `; it acts as ${esc(r.agent)}` : ''}.` : `${esc(f.name)} is disabled.`}</p>`;
      return layout({...nav(back), title: 'Done', trail: [[q({view: back}), back === 'agents' ? 'Agents' : 'Connections']], body: done + `<p class="gap-s"><a class="btn" href="${q({view: back, agent: op === 'agent.add' ? f.name : undefined})}">Continue</a></p>`});
    } catch (e) {
      return layout({...nav('overview'), title: 'Not done', body: `<p class="notice bad">${esc(e instanceof QError ? e.message : 'The action failed; nothing changed.')}</p>`, status: 400});
    }
  }
  const view = p.get('view') ?? 'overview';
  if (view === 'agents' && p.get('agent')) {
    const a = db.query('SELECT * FROM agent WHERE name = ? COLLATE NOCASE AND disabled IS NULL').get(p.get('agent')!) as Agent | null;
    return layout({...nav('agents'), ...(a ? agentPage(db, me, a, p) : {title: 'Agent', body: '<p class="empty">There is no active agent with this name.</p>'})});
  }
  const page = view === 'agentcomm' ? agentcomm(db, p) : view === 'agents' ? agentsList(db) : view === 'memory' ? await memory(db, me, p)
    : view === 'sessions' ? sessionsView(db, me, p) : view === 'connections' ? connections(db, me) : view === 'devices' ? devices(db, me) : view === 'more' ? more() : overview(db, me);
  return layout({...nav(['agentcomm', 'agents', 'memory', 'sessions', 'connections', 'devices', 'more'].includes(view) ? view : 'overview'), ...page});
}
