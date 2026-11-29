/** The shadow (TZ §7, gate 6): 6.0 on its own port over a memory file rebuilt from the latest 5.0 copy.
 * It replays a day of real recall queries and the write shapes 5.0 refused (audit 10: 119 of 848 gateway
 * writes in 30 days), and a 5.0 hook. Synthetic agents only; nothing leaves the machine.
 *   bun scripts/shadow.ts <5.0 copy> <empty work dir> */
import {Database} from 'bun:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const [copy, work] = process.argv.slice(2);
if (!copy || !work) throw new Error('usage: shadow.ts <5.0 copy> <empty work dir>');
fs.mkdirSync(work, {recursive: true});
const port = 21000 + Math.floor(Math.random() * 9000);
Object.assign(process.env, {QOOPIA_DATA_DIR: work, QOOPIA_PORT: String(port), QOOPIA_PUBLIC_PORT: String(port + 1), QOOPIA_SOCKET: path.join(work, 'q.sock')});
const {migrate5} = await import('../src/migrate/migrate5.ts');
const moved = await migrate5(copy, path.join(work, 'memory.db'), {exportDir: path.join(work, 'export-5')});
if (!moved.ok) { console.log(JSON.stringify(moved)); process.exit(1); }
const {openDb} = await import('../src/core/db.ts');
const {addAgent} = await import('../src/core/agents.ts');
const setup = openDb(path.join(work, 'memory.db'));
const owner = addAgent(setup, {name: 'shadow-owner', role: 'owner'}).key, agent = addAgent(setup, {name: 'shadow-agent'}).key;
addAgent(setup, {name: 'shadow-peer'});
setup.close();
const {serve} = await import('../src/core/server.ts');
const t0 = performance.now(), server = serve(), started = Math.round(performance.now() - t0);
const rss0 = process.memoryUsage().rss;
let id = 0;
const mcp = async (key: string, name: string, args: unknown, plain = true) => {
  const r = await fetch(`http://127.0.0.1:${port + 1}/mcp${plain ? '?codemode=off' : ''}`, {method: 'POST', headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: ++id, method: 'tools/call', params: {name, arguments: args}})});
  const j = await r.json() as any;
  return {error: !!j.result?.isError, body: j.result?.content?.[0]?.text ?? ''};
};
const old = new Database(copy, {readonly: true});
const last = (old.query('SELECT max(created_at) AS m FROM recall_log').get() as {m: string}).m;
const queries = (old.query("SELECT query_text AS q FROM recall_log WHERE created_at >= datetime(?, '-1 day') ORDER BY id").all(last) as {q: string}[]).map(r => r.q);
old.close();
const times: number[] = [];
let failed = 0, empty = 0, weak = 0, chars = 0;
for (const q of queries) {
  const t = performance.now(), r = await mcp(owner, 'recall', {query: q});
  times.push(performance.now() - t);
  if (r.error) { failed++; continue; }
  const j = JSON.parse(r.body);
  if (!j.hits.length) empty++;
  if (j.weak) weak++;
  chars = Math.max(chars, r.body.length);
}
const scripts = await Promise.all(queries.slice(0, 20).map(q => mcp(owner, 'execute', {code: 'const {hits} = await qoopia.recall({query: input}); return hits.map(h => h.id);', input: q}, false)));
// Shapes 5.0 refused, as agents wrote them through the gateway (audit 10-verify-write-error-rates).
const refusedIn5 = [
  ['note_create', {title: 'Release window', content: 'Fifteen minutes, rollback ready'}],
  ['note_create', {title: 'Deploy note', text: 'body', dry_run: false}],
  ['note_create', {body: 'Body instead of text'}],
  ['note_create', {text: 'Typed note', type: 'decision', subject_key: 'shadow/decision'}],
  ['agent_send', {to: 'shadow-peer', body: 'Hello from the shadow'}],
  ['agent_send', {to_agent: 'shadow-peer', text: 'text instead of body'}],
  ['remember', {title: 'Title only'}],
  ['remember', {content: 'content synonym', metadata: {a: 1}}],
  ['send', {recipient: 'shadow-peer', message: 'message synonym'}],
  ['note_update', {id: 'shadow/decision', content: 'updated through a synonym'}],
];
const writes = [];
for (const [name, args] of refusedIn5) writes.push({name, ...(await mcp(agent, name as string, args))});
const sent = writes.find(w => w.name === 'agent_send' && !w.error), msg = sent ? JSON.parse(sent.body).id : null;
if (msg) writes.push({name: 'agent_reply', ...(await mcp(agent, 'agent_reply', {session_id: JSON.parse(sent!.body).thread, message_id: msg, text: 'reply with message_id'}))});
const hook = await (await fetch(`http://127.0.0.1:${port + 1}/memory/continuity`, {method: 'POST', headers: {authorization: 'Bearer ' + agent, 'content-type': 'application/json'},
  body: JSON.stringify({session_id: 'shadow-1', project: '/work/shadow', runtime: 'claude_code', event: 'start', messages: [{id: 'u1', role: 'user', content: 'hi'}]})})).json() as any;
await Bun.sleep(3000);
const sorted = times.sort((a, b) => a - b), pct = (p: number) => Math.round(sorted[Math.floor((sorted.length - 1) * p)] ?? 0);
const report = {moved: {seconds: moved.seconds, counts: moved.counts}, start_ms: started, recall: {queries: queries.length, failed, empty, weak, p50_ms: pct(0.5), p95_ms: pct(0.95), max_chars: chars},
  scripts: {runs: scripts.length, failed: scripts.filter(s => s.error).length}, refused_in_5: {calls: writes.length, failed: writes.filter(w => w.error).map(w => `${w.name}: ${w.body.slice(0, 120)}`)},
  hook: {context: typeof hook.context === 'string' && hook.context.includes('[you]'), accepted: hook.accepted},
  rss_mb: {after_start: Math.round(rss0 / 1e6), after_replay: Math.round(process.memoryUsage().rss / 1e6)}, file_mb: Math.round(fs.statSync(path.join(work, 'memory.db')).size / 1e6)};
console.log(JSON.stringify(report, null, 1));
server.stop();
