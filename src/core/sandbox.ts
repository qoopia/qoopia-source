/** Code Mode on the server's side: execute reads, execute_write also saves and sends (decision Т1). The
 * only child process of the core: the same binary as `qoopia sandbox`, without database, keys or network;
 * at most four at once, none at rest — an idle one leaves after five minutes (plan П7). */
import os from 'node:os';
import {childPath} from './config.ts';
import path from 'node:path';
import type {DB} from './db.ts';
import type {Who} from './agents.ts';
import {QError, fail} from './errors.ts';
import {hex, sha256} from './hash.ts';
import {markRead} from './mail.ts';
import {ALIASES, VERBS, WRITES, call, tails} from './verbs.ts';
import {CODE_LINE, type Job} from './sandbox-prelude.ts';

export const LIMITS = {ms: 10_000, calls: 50, outChars: 20_000, codeChars: 20_000, memory: 32 << 20, stack: 512 << 10, writes: 20, mails: 5, procs: 4, wait: 2_000, idle: 300_000};
const READ = new Set(['recall', 'read', 'inbox', 'brief']);
const writeName = (n: string) => WRITES.has(n) || (ALIASES[n] ? WRITES.has(ALIASES[n]![0]) : ['session_save', 'agent_session_close'].includes(n));
const ALL = [...VERBS, ...Object.keys(ALIASES), 'session_save', 'agent_session_close'];
const HINT = 'recall → {hits, left}; read → {items}; inbox → {msgs, left}; brief → string';

type Proc = {child: Bun.Subprocess; on?: (m: any) => void; gone?: () => void; idle?: Timer};
const procs = new Set<Proc>(), idle: Proc[] = [], queue: (() => void)[] = [];
let active = 0;
const command = () => /^bun(\.exe)?$/.test(path.basename(process.execPath))
  ? [process.execPath, path.join(import.meta.dir, '../main.ts'), 'sandbox'] : [process.execPath, 'sandbox'];
function spawn(): Proc {
  const p: Proc = {} as Proc;
  p.child = Bun.spawn(command(), {cwd: os.tmpdir(), env: {PATH: childPath}, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore',
    serialization: 'json', ipc: m => p.on?.(m), onExit: () => { procs.delete(p); const i = idle.indexOf(p); if (i >= 0) idle.splice(i, 1); p.gone?.(); }});
  p.child.unref();
  procs.add(p);
  return p;
}
export const sandboxes = () => ({running: active, idle: idle.length, processes: procs.size});
export function stopSandboxes() { for (const p of procs) p.child.kill('SIGKILL'); }

async function slot() {
  if (active < LIMITS.procs) { active++; return; }
  const ok = await new Promise<boolean>(resolve => {
    const go = () => { clearTimeout(t); resolve(true); };
    const t = setTimeout(() => { queue.splice(queue.indexOf(go), 1); resolve(false); }, LIMITS.wait);
    queue.push(go);
  });
  if (!ok) throw new QError('BUSY', `all ${LIMITS.procs} sandboxes are running other scripts`, undefined, {retry_after_ms: 2000});
}
const free = () => { const next = queue.shift(); if (next) next(); else active--; };
const at = (stack: unknown, line?: unknown) => {
  const m = /:(\d+):(\d+)/.exec(String(stack ?? '')) ?? (line ? [0, line, 1] : null);
  return m ? `line ${Math.max(1, Number(m[1]) - CODE_LINE + 1)}:${m[2]} ` : '';
};
const asCode = (fix: {tool: string; arguments: unknown}) => `qoopia.${fix.tool}(${JSON.stringify(fix.arguments)})`;

/** Runs a script for `who`. Writes apply at once, one by one; mail read in execute_write is marked at the end. */
export async function execute(db: DB, who: Who, args: {code?: unknown; input?: unknown}, write: boolean) {
  const tool = write ? 'execute_write' : 'execute';
  if (typeof args.code !== 'string' || !args.code.trim()) fail('INVALID_INPUT', 'code is required: the body of an async function', {tool, arguments: {code: 'return await qoopia.brief();'}});
  const code = args.code as string;
  if (code.length > LIMITS.codeChars) fail('LIMIT', `code holds up to ${LIMITS.codeChars} characters; pass long text in input`);
  if (write && who.scope !== 'write') fail('FORBIDDEN', 'this connection may only read: use execute');
  const t0 = performance.now(), run = Number(db.run("INSERT INTO call(at, agent, key_id, via, auth, op, ok, ms) VALUES (?,?,?,?,?,?,0,0)",
    [Date.now(), who.agent.n, who.keyId, who.via, who.auth, tool]).lastInsertRowid);
  const writes: {op: string; id?: string; result?: string}[] = [], fixed: string[] = [], defer: string[] = [];
  let calls = 0, mails = 0, cold = false, response: Record<string, unknown> | undefined, err: string | null = null;
  await slot();
  const p = idle.pop() ?? (cold = true, spawn());
  if (p.idle) clearTimeout(p.idle);
  const deadline = Date.now() + LIMITS.ms;
  try {
    const nested = {...who, via: 'script' as const, run};
    const result = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new QError('LIMIT', `time limit 10 s reached after ${calls} calls`, undefined, {hint: 'batch ids into one qoopia.read({ids: […]})'})), LIMITS.ms + 500);
      p.gone = () => { clearTimeout(timer); reject(new QError('LIMIT', `time or memory limit reached after ${calls} calls`)); };
      p.on = async m => {
        if (m.result) { clearTimeout(timer); resolve(m.result); return; }
        const reply = (r: object) => { try { p.child.send({id: m.call, ...r}); } catch { /* gone: its exit ends the run */ } };
        const refuse = (code: string, message: string, fix?: string) => reply({error: {code, message, fix}});
        if (++calls > LIMITS.calls) return refuse('LIMIT', `more than ${LIMITS.calls} calls in one run`);
        if (!ALL.includes(m.name) || (!write && !READ.has(ALIASES[m.name]?.[0] ?? m.name))) return refuse('UNKNOWN_FUNCTION', `qoopia.${m.name} is not available here`);
        if (writeName(m.name)) {
          if (writes.length >= LIMITS.writes) return refuse('LIMIT', `more than ${LIMITS.writes} writes in one run; finish this run and continue in the next`);
          const mail = (ALIASES[m.name]?.[0] ?? m.name) === 'send';
          if (mail && ++mails > LIMITS.mails) return refuse('LIMIT', `more than ${LIMITS.mails} messages in one run`);
        }
        try {
          const out = await call({db, who: nested, defer: write ? defer : []}, m.name, m.args) as Record<string, any>;
          if (writeName(m.name)) writes.push({op: ALIASES[m.name]?.[0] ?? m.name, ...(out?.id ? {id: out.id} : {}), ...(out?.result ? {result: out.result} : {})});
          if (Array.isArray(out?.fixed)) fixed.push(...out.fixed.map((f: string) => `${m.name}: ${f}`));
          reply({ok: JSON.stringify(out ?? null)});
        } catch (e) {
          const q = e instanceof QError ? e : new QError('INTERNAL', 'the call failed on the server');
          refuse(q.code, q.message, q.fix ? asCode(q.fix) : undefined);
        }
      };
      p.child.send({code, input: JSON.stringify(args.input ?? null), names: ALL.filter(n => write || READ.has(ALIASES[n]?.[0] ?? n) || writeName(n)),
        readOnly: write ? [] : ALL.filter(writeName), deadline, memory: LIMITS.memory, stack: LIMITS.stack, outChars: LIMITS.outChars} satisfies Job);
    });
    const tail = {calls, ...(result.logs?.length ? {logs: result.logs} : {}), ...(writes.length ? {writes} : {}), ...(fixed.length ? {fixed} : {})};
    if (result.fail) {
      const f = result.fail;
      if (f.limit) throw new QError('LIMIT', f.limit === 'time' ? `time limit 10 s reached after ${calls} calls` : 'memory limit of the script reached', undefined, {hint: 'batch ids into one qoopia.read({ids: […]})', ...tail});
      const msg = String(f.message ?? ''), coded = /^([A-Z_]+): ([\s\S]*)$/.exec(msg);
      if (f.syntax) throw new QError('SCRIPT_SYNTAX', `${at(f.stack, f.line)}${msg}`.slice(0, 300), {tool, arguments: {code: 'const {hits} = await qoopia.recall({query: "plan"}); return hits.map(h => h.id);'}}, tail);
      if (coded) throw new QError(coded[1]!, `${at(f.stack)}${coded[2]}`.slice(0, 300), f.fix ? {tool: writeName(String(f.fix).slice(7).split('(')[0]!) ? 'execute_write' : tool, arguments: {code: `return await ${f.fix};`}} : undefined, tail);
      const timers = /'(setTimeout|set[I]nterval|fe[t]ch|require|process|import)'/.test(msg);
      throw new QError('SCRIPT_ERROR', `${at(f.stack)}${f.name && f.name !== 'Error' ? f.name + ': ' : ''}${msg}`.slice(0, 300), undefined,
        {hint: timers ? 'only qoopia.*, input, console.log and plain JavaScript exist here: no timers, network or imports' : HINT, ...tail});
    }
    const text = JSON.parse(result.done).result, json = JSON.stringify(text ?? null), long = json.length > LIMITS.outChars;
    if (write && !long) markRead(db, who, defer);
    response = {result: long ? json.slice(0, LIMITS.outChars) : text, ...tail, ...(long ? {truncated: true, chars: json.length} : {}),
      ...(text === null || text === undefined ? {hint: 'the script returned nothing: end it with return <value>'} : {}), ...tails(db, who)};
    return response;
  } catch (e) {
    err = e instanceof QError ? e.code : 'INTERNAL';
    if (e instanceof QError && writes.length && !('writes' in e.extra)) e.extra.writes = writes;
    throw e;
  } finally {
    p.on = p.gone = undefined;
    if (err === null || err === 'SCRIPT_ERROR' || err === 'SCRIPT_SYNTAX' || (err !== 'LIMIT' && procs.has(p))) {
      idle.push(p);
      p.idle = setTimeout(() => p.child.kill('SIGKILL'), LIMITS.idle);
      p.idle.unref();
    } else p.child.kill('SIGKILL');
    free();
    db.run('UPDATE call SET ok = ?, err = ?, ms = ?, k = ?, chars_out = ?, flags = ? WHERE n = ?', [err ? 0 : 1, err, Math.round(performance.now() - t0), calls,
      response ? JSON.stringify(response).length : 0, `writes=${writes.length}${response?.truncated ? ',truncated' : ''}${cold ? ',cold' : ''},code=${code.length},${hex(sha256(code)).slice(0, 8)}`, run]);
  }
}
