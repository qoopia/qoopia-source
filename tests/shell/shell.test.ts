/** The shell against a running core: the wake adapter pushes the old body with a valid signature and acks;
 * the hook client brings the start block, sends only spoken turns once, writes the checkpoint, installs. */
import {afterAll, beforeAll, describe, expect, test} from 'bun:test';
import {createHmac} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {handler} from '../../src/core/http.ts';
import {send} from '../../src/core/mail.ts';
import {addAgent} from '../../src/core/agents.ts';
import {payload, push, route} from '../../src/shell/wake.ts';
import {install, runHook, turnsOf} from '../../src/shell/hook.ts';
import {admin, paths} from '../../src/shell/package.ts';
import {fresh} from '../core/helpers.ts';
import {VERSION} from '../../src/core/version.ts';

const f = fresh();
let server: ReturnType<typeof Bun.serve>, url = '';
beforeAll(() => { server = Bun.serve({port: 0, hostname: '127.0.0.1', fetch: handler(f.db, 'public')}); url = `http://127.0.0.1:${server.port}`; });
afterAll(() => { server.stop(true); f.close(); });

describe('qoopia wake', () => {
  test('pushes the 5.0 body signed with HMAC, and the acked letters are read', async () => {
    const runtime = addAgent(f.db, {name: 'wake-adapter', role: 'runtime'});
    f.db.run('UPDATE agent SET runtime = ? WHERE n = ?', [runtime.agent.n, f.aidan.n]);
    let seen: any = null, signature = '';
    const receiver = Bun.serve({port: 0, fetch: async r => { const body = await r.text(); signature = r.headers.get('x-webhook-signature') ?? ''; seen = {body, parsed: JSON.parse(body)}; return Response.json({accepted: true}); }});
    send(f.db, f.who(f.tim), {to: 'aidan', text: 'Gates are green\nsee the report'});
    const w = await (await fetch(url + '/v1/wait?timeout=1', {headers: {authorization: 'Bearer ' + runtime.key}})).json() as any;
    const env = {AGENTCOMM_AIDAN_WEBHOOK_URL: `http://127.0.0.1:${receiver.port}/hook`, AGENTCOMM_AIDAN_WEBHOOK_SECRET: 's3cret', AGENTCOMM_AIDAN_WEBHOOK_AGENT_ID: f.aidan.id};
    const r = route(env, w.wakes[0])!;
    expect(await push(w.wakes[0], r)).toBe(true);
    expect(signature).toBe(createHmac('sha256', 's3cret').update(seen.body).digest('hex'));
    expect(seen.parsed).toMatchObject({event_type: 'agentcomm_wake', from_agent: 'tim', to_agent: 'aidan', to_agent_id: f.aidan.id, topic: 'Gates are green', message_count: 1});
    expect(seen.parsed.messages_text).toContain('> see the report');
    await fetch(url + '/v1/ack', {method: 'POST', headers: {authorization: 'Bearer ' + runtime.key}, body: JSON.stringify({wake: w.wakes[0].wake})});
    expect((f.db.query('SELECT count(*) AS c FROM mail WHERE rcpt = ? AND read_at IS NULL').get(f.aidan.n) as {c: number}).c).toBe(0);
    expect(route({...env, AGENTCOMM_AIDAN_WEBHOOK_AGENT_ID: 'someone else'}, w.wakes[0])).toBeNull();
    expect(JSON.parse(payload({...w.wakes[0], msgs: [w.wakes[0].msgs[0], w.wakes[0].msgs[0]]})).messages_text).toContain('message 2 of 2');
    receiver.stop(true);
  });
});

describe('qoopia hook', () => {
  test('only what the human and the agent said is taken from a transcript', () => {
    const rows = [{type: 'user', uuid: 'u1', message: {role: 'user', content: 'Please move the backup'}},
      {type: 'assistant', uuid: 'a1', message: {role: 'assistant', content: [{type: 'text', text: 'Moved it.'}, {type: 'tool_use', name: 'Bash', input: {}}]}},
      {type: 'user', uuid: 'u2', message: {role: 'user', content: [{type: 'tool_result', content: 'stdout'}]}},
      {type: 'user', uuid: 'u3', message: {role: 'user', content: '<local-command-stdout>ok</local-command-stdout>'}}];
    expect(rows.flatMap(r => turnsOf(JSON.stringify(r), 'claude_code')).map(t => t.text)).toEqual(['Please move the backup', 'Moved it.']);
    const codex = {type: 'response_item', payload: {type: 'message', role: 'user', content: [{type: 'input_text', text: 'hello codex'}]}};
    expect(turnsOf(JSON.stringify(codex), 'codex')[0]!.text).toBe('hello codex');
    expect(turnsOf(JSON.stringify({type: 'response_item', payload: {type: 'function_call', name: 'shell'}}), 'codex')).toEqual([]);
  });
  test('start block in, turns once, checkpoint at the end; install and uninstall', async () => {
    const dir = path.join(f.dir, 'profile'), transcript = path.join(f.dir, 't.jsonl');
    const r = install({runtime: 'claude_code', url, key: f.keys.tim, profile: dir, binary: '/usr/local/bin/qoopia'});
    const settings = JSON.parse(fs.readFileSync(r.hooks!, 'utf8'));
    expect(Object.keys(settings.hooks)).toEqual(['SessionStart', 'Stop', 'PreCompact', 'SessionEnd']);
    expect(settings.mcpServers).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(path.join(dir, '.claude.json'), 'utf8')).mcpServers.qoopia.url).toBe(url + '/mcp');
    const cfg = r.config!;
    const start = JSON.parse(await runHook(cfg, JSON.stringify({hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', cwd: '/work/q6'})));
    expect(start.hookSpecificOutput.additionalContext).toContain('[you] tim');
    fs.writeFileSync(transcript, [{type: 'user', uuid: 'x1', message: {role: 'user', content: 'Ship 6.0'}}, {type: 'assistant', uuid: 'x2', message: {role: 'assistant', content: 'On it'}}].map(x => JSON.stringify(x)).join('\n') + '\n');
    const stop = {hook_event_name: 'Stop', session_id: 's1', transcript_path: transcript, cwd: '/work/q6'};
    await runHook(cfg, JSON.stringify(stop));
    await runHook(cfg, JSON.stringify(stop));
    expect((f.db.query("SELECT count(*) AS c FROM turn WHERE session = 's1'").get() as {c: number}).c).toBe(2);
    await runHook(cfg, JSON.stringify({...stop, hook_event_name: 'PreCompact'}));
    expect((f.db.query("SELECT body FROM note WHERE key = 'cp//work/q6'").get() as {body: string}).body).toContain('[user] Ship 6.0');
    install({runtime: 'claude_code', profile: dir, remove: true});
    const after = JSON.parse(fs.readFileSync(r.hooks!, 'utf8'));
    expect(after.hooks).toEqual({});
    expect(JSON.parse(fs.readFileSync(path.join(dir, '.claude.json'), 'utf8')).mcpServers.qoopia).toBeUndefined();
  });
});

describe('qoopia open on another machine', () => {
  test('the owner operations go to the private address with an owner key; an agent key is refused', async () => {
    const priv = Bun.serve({port: 0, hostname: '127.0.0.1', fetch: handler(f.db, 'private')});
    try {
      const p = paths(path.join(f.dir, 'panel'));
      fs.mkdirSync(p.data, {recursive: true});
      fs.writeFileSync(p.remote, JSON.stringify({url: `http://127.0.0.1:${priv.port}/`, key: f.keys.owner}));
      expect(await admin(p, {op: 'status'})).toMatchObject({version: VERSION});
      expect((await admin(p, {op: 'agents'}) as {name: string}[]).map(a => a.name)).toContain('tim');
      fs.writeFileSync(p.remote, JSON.stringify({url: `http://127.0.0.1:${priv.port}`, key: f.keys.tim}));
      expect(await admin(p, {op: 'status'})).toMatchObject({error: 'FORBIDDEN'});
    } finally { priv.stop(true); }
  });
});

