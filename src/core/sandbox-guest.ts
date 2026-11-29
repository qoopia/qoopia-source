/** The script executor: `qoopia sandbox`, a child process of the server with no database, keys, network
 * or files. One QuickJS-WASM instance per run with capped memory; only JSON crosses the boundary; a
 * second thread kills the process a second after the deadline (research 12, §3.5). */
import {newQuickJSWASMModuleFromVariant, newVariant, type QuickJSContext, type QuickJSHandle} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import {PRELUDE, type Job} from './sandbox-prelude.ts';

// In the compiled binary the CommonJS variant arrives wrapped in {default}; unwrapped, the memory cap holds.
const base = (variant as {default?: typeof variant}).default ?? variant;
const replies = new Map<number, (r: {ok?: string; error?: {code: string; message: string; fix?: string}}) => void>();
let seq = 0, poke: (() => void) | undefined;



async function run(j: Job) {
  const module = await newQuickJSWASMModuleFromVariant(newVariant(base, {wasmMemory: new WebAssembly.Memory({initial: 256, maximum: Math.max(256, Math.ceil(j.memory * 2 / 65536))})}));
  const rt = module.newRuntime();
  rt.setMemoryLimit(j.memory); rt.setMaxStackSize(j.stack);
  rt.setInterruptHandler(() => Date.now() >= j.deadline);
  const vm: QuickJSContext = rt.newContext(), logs: string[] = [], pending = new Set<ReturnType<typeof vm.newPromise>>();
  let chars = 0, outcome: {done?: string; fail?: Record<string, unknown>} | undefined, exhausted = false;
  const fn = (name: string, f: (...a: QuickJSHandle[]) => QuickJSHandle | void) => { const h = vm.newFunction(name, f); vm.setProp(vm.global, name, h); h.dispose(); };
  const api = vm.newObject();
  try {
    for (const name of j.names) {
      const h = vm.newFunction(name, arg => {
        if (j.readOnly.includes(name)) throw new Error(`READ_ONLY: qoopia.${name} changes memory and is not available in execute; send the same code to execute_write`);
        const args = arg ? vm.dump(arg) : {};
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error(`INVALID_INPUT: qoopia.${name} takes one object of named arguments`);
        const d = vm.newPromise(), id = ++seq;
        pending.add(d);
        replies.set(id, r => {
          try {
            if (r.ok !== undefined) {
              const parse = vm.getProp(vm.getProp(vm.global, 'JSON'), 'parse');
              const s = vm.newString(r.ok), v = vm.unwrapResult(vm.callFunction(parse, vm.undefined, s));
              d.resolve(v); v.dispose(); s.dispose(); parse.dispose();
            } else {
              const e = vm.newError({name: 'Error', message: `${r.error!.code}: ${r.error!.message}`});
              vm.setProp(e, 'code', vm.newString(r.error!.code));
              if (r.error!.fix) vm.setProp(e, 'fix', vm.newString(r.error!.fix));
              d.reject(e); e.dispose();
            }
          } catch { exhausted = true; }
          poke?.();
        });
        process.send!({call: id, name, args});
        return d.handle;
      });
      vm.setProp(api, name, h); h.dispose();
    }
    vm.setProp(vm.global, '__api', api);
    const input = vm.newString(j.input); vm.setProp(vm.global, '__input', input); input.dispose();
    fn('__log', v => { const s = vm.getString(v); chars += s.length; if (chars <= j.outChars) logs.push(s); });
    fn('__done', v => { outcome = {done: vm.getString(v)}; });
    fn('__fail', v => { outcome = {fail: vm.dump(v) as Record<string, unknown>}; });
    const r = vm.evalCode(PRELUDE + j.code + `\n})().then(v => __done(__stringify({result: v === undefined ? null : v})),
      e => __fail({name: e && e.name, message: String(e && e.message !== undefined ? e.message : e), code: e && e.code, fix: e && e.fix, stack: e && e.stack}));`);
    if (r.error) {
      const e = vm.dump(r.error) as {name?: string; message?: string; stack?: string, lineNumber?: number};
      r.error.dispose();
      return {fail: {syntax: true, name: e?.name, message: e?.message, stack: e?.stack, line: e?.lineNumber}};
    }
    r.value.dispose();
    while (!outcome) {
      if (exhausted) return {fail: {limit: 'memory'}};
      if (Date.now() >= j.deadline) return {fail: {limit: 'time'}};
      const jobs = rt.executePendingJobs(100);
      if (jobs.error) { const e = vm.dump(jobs.error); jobs.error.dispose(); return {fail: {name: 'Error', message: String((e as {message?: string})?.message ?? e)}}; }
      if (outcome) break;
      await new Promise<void>(resolve => { const t = setTimeout(resolve, 10); poke = () => { clearTimeout(t); resolve(); }; });
    }
    return {...outcome, logs};
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError || (e instanceof Error && e.name.startsWith('QuickJS'))) return {fail: {limit: 'memory'}};
    return {fail: {name: 'Error', message: String((e as Error)?.message ?? e)}};
  } finally {
    replies.clear(); poke = undefined;
    try { for (const d of pending) d.dispose(); api.dispose(); vm.dispose(); rt.dispose(); } catch { /* an exhausted instance is dropped with the run */ }
  }
}
export function runGuest() {
  const watchdog = new Worker(URL.createObjectURL(new Blob(
    ["let d=Infinity;onmessage=e=>{d=e.data};const t=()=>{if(Date.now()>d)process.kill(process.pid,'SIGKILL');setTimeout(t,250)};t();"], {type: 'text/javascript'})));
  process.on('disconnect', () => process.exit(0));
  process.on('message', async (m: {id: number; ok?: string; error?: {code: string; message: string; fix?: string}} | Job) => {
    if ('id' in m) { const r = replies.get(m.id); replies.delete(m.id); r?.(m); return; }
    watchdog.postMessage(m.deadline + 1000);
    try { process.send!({result: await run(m)}); } catch (e) { process.send!({result: {fail: {name: 'Error', message: String(e)}}}); }
    finally { watchdog.postMessage(Infinity); }
  });
}
