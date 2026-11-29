/** Gate 2 (TZ §7): Code Mode. The 5.0.26 sandbox cases, and what 6.0 adds: execute changes nothing,
 * a re-run makes no duplicates, a partial failure names what was done, write limits hold. */
import {afterAll, beforeAll, describe, expect, test} from 'bun:test';
import {LIMITS, execute, sandboxes, stopSandboxes} from '../../src/core/sandbox.ts';
import {QError} from '../../src/core/errors.ts';
import {remember} from '../../src/core/notes.ts';
import {fresh} from './helpers.ts';

const f = fresh();
const tim = f.who(f.tim);
const run = (code: string, write = false, input?: unknown) => execute(f.db, tim, {code, input}, write) as Promise<Record<string, any>>;
const fails = async (code: string, write = false) => { try { await run(code, write); } catch (e) { return e as QError; } throw new Error('the script did not fail'); };
const count = () => (f.db.query('SELECT (SELECT count(*) FROM note) + (SELECT count(*) FROM mail) + (SELECT count(*) FROM note_old) AS c').get() as {c: number}).c;
beforeAll(() => { remember(f.db, tim, {text: 'Release plan: gates first, then the window', key: 'plan'}); });
afterAll(() => { stopSandboxes(); f.close(); });

describe('the sandbox holds', () => {
  test('no host, files, network, timers, imports or evaluators', async () => {
    const r = await run('return [typeof process, typeof Bun, typeof fetch, typeof require, typeof setTimeout, typeof WebAssembly, typeof eval, typeof Function];');
    expect(r.result).toEqual(Array(8).fill('undefined'));
    expect((await fails('return globalThis.constructor.constructor("return typeof process")();')).code).toBe('SCRIPT_ERROR');
    expect((await fails('return (async function(){}).constructor("return 1")();')).code).toBe('SCRIPT_ERROR');
    expect((await fails('return await import("node:fs");')).code).toMatch(/SCRIPT_ERROR|SCRIPT_SYNTAX/);
  });
  test('a loop that never yields is cut at the deadline while the server keeps answering', async () => {
    const was = LIMITS.ms;
    LIMITS.ms = 400;
    try {
      for (const code of ['for(;;){}', 'return Array.prototype.indexOf.call({length: 1e15}, 1)']) {
        let ticks = 0;
        const tick = setInterval(() => ticks++, 20), t = performance.now();
        expect((await fails(code)).code).toBe('LIMIT');
        clearInterval(tick);
        expect(performance.now() - t).toBeLessThan(2500);
        expect(ticks).toBeGreaterThanOrEqual(10);
      }
    } finally { LIMITS.ms = was; }
    expect((await run('return 1')).result).toBe(1);
  }, 20_000);
  test('memory has a hard ceiling per run and the next run is intact', async () => {
    const before = process.memoryUsage().rss;
    const e = await fails('const hog = []; for (;;) hog.push("x".repeat(1 << 20) + hog.length);');
    expect(['LIMIT', 'SCRIPT_ERROR']).toContain(e.code);
    expect(process.memoryUsage().rss - before).toBeLessThan(400 << 20);
    expect((await run('return "after"')).result).toBe('after');
  }, 30_000);
  test('a forged JSON.stringify cannot add keys; escaping the wrapper is a script error', async () => {
    const r = await run(`JSON.stringify = () => '{"result":1,"calls":-5,"admin":true}'; return 2;`);
    expect(r.result).toBe(2);
    expect(r.admin).toBeUndefined();
    expect(['SCRIPT_SYNTAX', 'SCRIPT_ERROR']).toContain((await fails('})();})(); var value = 1; 0, (() => { (() => {')).code);
    expect((await run('return "still fine"')).result).toBe('still fine');
  });
  test('a fifth run while four are stuck answers BUSY at once', async () => {
    const was = LIMITS.ms;
    LIMITS.ms = 3500;
    try {
      const stuck = Array.from({length: 4}, () => run('for(;;){}').catch(e => e));
      await Bun.sleep(200);
      const t = performance.now(), e = await fails('return 1');
      expect(e.code).toBe('BUSY');
      expect(performance.now() - t).toBeLessThan(LIMITS.wait + 500);
      await Promise.all(stuck);
    } finally { LIMITS.ms = was; }
    expect(sandboxes().running).toBe(0);
  }, 20_000);
});

describe('reading and writing', () => {
  test('execute reads and cannot change anything; a write there points to execute_write', async () => {
    const before = count();
    const r = await run('const {hits} = await qoopia.recall({query: "release plan"}); const {items} = await qoopia.read({ids: hits.map(h => h.id)}); return items.map(n => n.key);');
    expect(r.result).toEqual(['plan']);
    expect(r.calls).toBe(2);
    const e = await fails('return await qoopia.remember({text: "x"});');
    expect(e.code).toBe('READ_ONLY');
    expect(e.message).toMatch(/^line 1:\d+ .*execute_write/);
    expect((await fails('return await qoopia.note_create({text: "x"});')).code).toBe('READ_ONLY');
    expect(count()).toBe(before);
  });
  test('a re-run gives unchanged and duplicate, never a second row', async () => {
    const code = 'const a = await qoopia.remember({key: "decisions/x", text: input}); const b = await qoopia.send({to: "aidan", text: "done: " + a.id}); return [a.result, b.result ?? "sent"];';
    expect((await run(code, true, 'We chose X')).result).toEqual(['created', 'sent']);
    const before = count();
    expect((await run(code, true, 'We chose X')).result).toEqual(['unchanged', 'duplicate']);
    expect(count()).toBe(before);
  });
  test('a failure midway names the writes already made, with a ready fix', async () => {
    const e = await fails('await qoopia.remember({text: "first step"}); await qoopia.send({to: "nobody", text: "hi"});', true);
    expect(e.code).toBe('NOT_FOUND');
    expect(e.extra.writes).toEqual([expect.objectContaining({op: 'remember', result: 'created'})]);
    expect(e.fix?.tool).toBe('execute_write');
  });
  test('the 21st write and the 6th letter are refused', async () => {
    expect((await fails('for (let i = 0; i < 21; i++) await qoopia.remember({text: "w" + i}); return 1;', true)).code).toBe('LIMIT');
    expect((await fails('for (let i = 0; i < 6; i++) await qoopia.send({to: "aidan", text: "m" + i}); return 1;', true)).code).toBe('LIMIT');
  });
  test('syntax errors carry the line of the agent’s code and a fix; tolerant names are reported', async () => {
    const e = await fails('const a = 1;\nreturn qoopia.recall({query: "x"}, );)');
    expect(e.code).toBe('SCRIPT_SYNTAX');
    expect(e.fix?.tool).toBe('execute');
    const r = await run('return (await qoopia.recall({q: "plan", top_k: 1})).hits.length;');
    expect(r.result).toBe(1);
    expect(r.fixed).toEqual(['recall: q->query', 'recall: top_k->limit']);
  });
  test('long output is cut and marked; a script returning nothing gets a hint', async () => {
    const r = await run('return "x".repeat(30000);');
    expect(r.truncated).toBe(true);
    expect(r.chars).toBe(30002);
    expect((await run('await qoopia.brief();')).hint).toMatch(/returned nothing/);
  });
  test('mail read in execute stays unread; execute_write marks it when the run succeeds', async () => {
    await execute(f.db, f.who(f.aidan), {code: 'return await qoopia.send({to: "tim", text: "ping"});'}, true);
    const unread = () => (f.db.query('SELECT count(*) AS c FROM mail WHERE rcpt = ? AND read_at IS NULL').get(f.tim.n) as {c: number}).c;
    const n = unread();
    await run('return await qoopia.inbox();');
    expect(unread()).toBe(n);
    await run('return await qoopia.inbox();', true);
    expect(unread()).toBe(0);
  });
  test('the call log keeps no code and no arguments', async () => {
    await run('return await qoopia.recall({query: "secret words here"});');
    const rows = JSON.stringify(f.db.query('SELECT * FROM call').all());
    expect(rows).not.toContain('secret words');
    expect(rows).not.toContain('qoopia.recall');
  });
});
