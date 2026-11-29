/** Renders every dashboard view from a synthetic memory (no real data) into static pages for design review:
 *   bun scripts/dashboard-preview.ts <out dir>     then screenshot each page in light and dark, phone and desktop. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {addAgent} from '../src/core/agents.ts';
import {openDb} from '../src/core/db.ts';
import {handler} from '../src/core/http.ts';
import {send} from '../src/core/mail.ts';
import {remember} from '../src/core/notes.ts';
import {addTurns} from '../src/core/turns.ts';
import {FONT_FILE} from '../src/core/status-ui.ts';

const out = path.resolve(process.argv[2] ?? 'dashboard-preview');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-preview-')), db = openDb(path.join(dir, 'memory.db'), {create: true});
const now = Date.now(), min = 60_000;
const owner = addAgent(db, {name: 'Askhat', role: 'owner'}), wake = addAgent(db, {name: 'qoopia-wake', role: 'runtime'}).agent;
const mk = (name: string, o: {steward?: boolean; seen?: number; ws?: string; woken?: boolean} = {}) => {
  const a = addAgent(db, {name, steward: o.steward, ws: o.ws, runtime: o.woken ? wake.n : null}).agent;
  db.run('UPDATE agent SET seen = ?, created = ? WHERE n = ?', [o.seen === undefined ? null : now - o.seen * min, now - 40 * 1440 * min, a.n]);
  return {...a, who: {agent: a, via: 'mcp' as const, auth: 'key' as const, scope: 'write' as const, keyId: null}};
};
const liam = mk('Liam', {steward: true, seen: 2, woken: true}), tim = mk('Tim', {seen: 6, woken: true}), aidan = mk('Aidan', {seen: 35, woken: true});
const kiri = mk('KIRI', {seen: 120, woken: true}), leo = mk('Leo', {seen: 3000, woken: true}), gpt = mk('GPT', {seen: 18}), codex = mk('Qoopia Codex memory', {seen: 50});
mk('Diana', {seen: 1500, ws: 'family', woken: true});
mk('iPhone 2026-11-25', {seen: 1});
const letter = (from: typeof liam, to: typeof liam, text: string, ago: number, o: {read?: boolean; re?: string; tries?: number} = {}) => {
  const r = send(db, from.who, {to: to.name, text, re: o.re}) as {id: string};
  db.run('UPDATE mail SET at = ?, read_at = ?, wake_tries = ? WHERE id = ?', [now - ago * min, o.read === false ? null : now - (ago - 1) * min, o.tries ?? 1, r.id]);
  return r.id;
};
const a1 = letter(liam, tim, 'Tim, the 6.0 rollout is live on Corsair. Please check the release health monitor and tell me if anything is red.', 95);
letter(tim, liam, 'Checked. Monitor says OK: public 5.0.25, owner preview 6.0.0 on memory.\nNightly copy at 10:45 passed, rehearsal start took 1 s.', 88, {re: a1});
letter(liam, tim, 'Great. Keep an eye on wake delivery for the next 72 hours; the threshold is 95% per day.', 80, {re: a1});
letter(tim, liam, 'Will do. I will send a short report every morning.', 12, {re: a1, read: false});
const b1 = letter(aidan, liam, 'Happy Cake menu sync finished: 214 items, 3 price changes, no missing photos.', 240);
letter(liam, aidan, 'Thanks. Please put the three price changes into a note with the key happycake.menu.prices so the team can find them.', 230, {re: b1});
letter(kiri, leo, 'Leo, can you look at the translation of the onboarding letter? The Russian version reads a bit stiff in the second paragraph.', 400, {read: false, tries: 3});
letter(gpt, liam, 'Draft of the investor update is ready in memory under investor.update.2026-11. Two numbers need your confirmation before Friday.', 25, {read: false});
letter(codex, tim, 'Gates are green on release/6.0.1 after the hook fix. 86 tests, 16 s.', 600);
const note = (who: typeof liam, text: string, key?: string, kind?: 'rule' | 'checkpoint') => remember(db, who.who, {text, key, ...(kind ? {kind} : {}), ...(kind === 'rule' ? {for: '*'} : {})} as never);
note(liam, 'Release checklist for Qoopia:\n1. Gates green\n2. Rehearsal of the window and the rollback\n3. Owner preview first, public only on his final go\n4. Release note in memory', 'qoopia.release.checklist');
note(aidan, 'Three price changes on 2026-11-24: Napoleon 6" from $34 to $36, Honey cake slice from $6.5 to $7, Delivery fee from $8 to $9.', 'happycake.menu.prices');
note(gpt, 'Investor update, November: revenue up 18% month over month; two numbers wait for confirmation (gross margin and runway).', 'investor.update.2026-11');
note(liam, 'Answer the owner in Russian, short and plain.', undefined, 'rule');
note(tim, 'Session in qoopia-6.0.0 ended. Last turns: monitor OK, nightly copy passed, next step is the 72 hour watch.', 'cp/qoopia-6.0.0', 'checkpoint');
addTurns(db, tim.who, {session: 'tim-2026-11-24', project: 'qoopia-6.0.0', turns: [
  {uid: 'u1', role: 'user', text: 'Check the release monitor and the nightly copy.'},
  {uid: 'a1', role: 'assistant', text: 'The monitor reports OK for the owner preview 6.0.0. The nightly copy at 10:45 passed: snapshot, file check and a test start of 6.0 on the copy in 1 s.'}]});
addTurns(db, liam.who, {session: 'liam-2026-11-24', project: 'fleet', turns: [{uid: 'u1', role: 'user', text: 'What is waiting for me today?'}, {uid: 'a1', role: 'assistant', text: 'Two numbers in the investor update and the Russian text of the onboarding letter.'}]});
db.run("INSERT INTO oauth_client(id, name, redirect_uris, approved, created) VALUES ('c1', 'ChatGPT', '[]', ?, ?), ('c2', 'Claude', '[]', ?, ?)", [now - 30 * 1440 * min, now - 30 * 1440 * min, now - 9 * 1440 * min, now - 9 * 1440 * min]);
db.run("INSERT INTO oauth_token(hash, kind, agent, client, scope, expires) VALUES ('h1', 'refresh', ?, 'c1', 'read write', ?), ('h2', 'refresh', ?, 'c2', 'read write', ?)", [gpt.n, now + 9e9, liam.n, now + 9e9]);

const priv = handler(db, 'private'), auth = {authorization: 'Bearer ' + owner.key};
const pair = (a: {id: string}, b: {id: string}) => `${a.id}~${b.id}`;
const ids = Object.fromEntries((db.query('SELECT id, key FROM note WHERE key IS NOT NULL').all() as {id: string; key: string}[]).map(r => [r.key, r.id]));
const pages: Record<string, string> = {overview: '', agentcomm: 'view=agentcomm', pair: `view=agentcomm&pair=${pair(liam, tim)}`, agents: 'view=agents', agent: 'view=agents&agent=Liam',
  memory: 'view=memory', search: 'view=memory&q=price', note: `view=memory&note=${ids['qoopia.release.checklist']}`, sessions: 'view=sessions', session: 'view=sessions&session=tim-2026-11-24',
  connections: 'view=connections', devices: 'view=devices', more: 'view=more'};
fs.mkdirSync(out, {recursive: true});
fs.copyFileSync(FONT_FILE, path.join(out, 'manrope.woff2'));
for (const [name, query] of Object.entries(pages)) {
  const html = await (await priv(new Request('http://127.0.0.1:3738/status' + (query ? '?' + query : ''), {headers: auth}))).text();
  fs.writeFileSync(path.join(out, name + '.html'), html.replaceAll('/status/manrope.woff2', 'manrope.woff2'));
}
fs.writeFileSync(path.join(out, 'join.html'), (await (await priv(new Request('http://127.0.0.1:3738/status'))).text()).replaceAll('/status/manrope.woff2', 'manrope.woff2'));
db.close();
fs.rmSync(dir, {recursive: true, force: true});
console.log(JSON.stringify({out, pages: [...Object.keys(pages), 'join']}));
