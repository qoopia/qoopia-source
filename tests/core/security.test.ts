/** The 6.0.1 security fixes, as the attacks of the review after 6.0.0 (docs/6.0.1/BACKLOG.md 2, 3 and 7), on
 * synthetic agents only: a connection never acts as the agent its client names; an operator manages plain agents
 * of its own space and never memory; a read-only connection issues no keys and saves nothing. */
import {afterAll, describe, expect, test} from 'bun:test';
import {createHash} from 'node:crypto';
import {adminOp} from '../../src/core/admin.ts';
import {addAgent, byKey} from '../../src/core/agents.ts';
import {handler} from '../../src/core/http.ts';
import {stopSandboxes} from '../../src/core/sandbox.ts';
import {call} from '../../src/core/verbs.ts';
import {fresh} from './helpers.ts';

const f = fresh();
afterAll(() => { stopSandboxes(); f.close(); });
const priv = handler(f.db, 'private'), pub = handler(f.db, 'public');
const req = (h: typeof priv, method: string, path: string, body?: unknown, key?: string | null) => h(new Request('http://q' + path, {method,
  headers: {...(key ? {authorization: 'Bearer ' + key} : {}), 'content-type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)}));
const admin = async (key: string, body: object) => { const r = await req(priv, 'POST', '/v1/admin', body, key); return {status: r.status, body: await r.json() as any}; };
let id = 0;
const tool = async (key: string, name: string, args: object, path = '/mcp?codemode=off') => {
  const r = await (await req(pub, 'POST', path, {jsonrpc: '2.0', id: ++id, method: 'tools/call', params: {name, arguments: args}}, key)).json() as any;
  return {...JSON.parse(r.result.content[0].text), _error: !!r.result.isError};
};
const role = (name: string, ws = 'main') => (f.db.query('SELECT role, steward, review FROM agent WHERE name = ? AND ws = ? AND disabled IS NULL').get(name, ws) as {role: string; steward: number; review: number} | null);
const ownerKeyHash = () => (f.db.query('SELECT key_hash FROM agent WHERE n = ?').get(f.owner.n) as {key_hash: string}).key_hash;

const ops = addAgent(f.db, {name: 'ops', role: 'operator'});
const opsKey = ops.key;

describe('3. the operator cannot become the owner', () => {
  test('agent.add: no owner, no operator, no other space, no stewardship or review', async () => {
    for (const body of [{name: 'boss', role: 'owner'}, {name: 'ops2', role: 'operator'}, {name: 'far', ws: 'family'}, {name: 'st', steward: true}, {name: 'rv', review: true}]) {
      const r = await admin(opsKey, {op: 'agent.add', ...body});
      expect(r.status).toBe(403);
      expect(role(body.name, (body as {ws?: string}).ws)).toBeNull();
    }
    expect((await admin(opsKey, {op: 'agent.add', name: 'runner', role: 'runtime'})).body.key).toStartWith('q_');
    expect((await admin(opsKey, {op: 'agent.add', name: 'helper'})).body.key).toStartWith('q_');
    expect(role('helper')).toMatchObject({role: 'agent', steward: 0, review: 0});
  });

  test('agent.set and agent.rotate never reach the owner, an operator or a steward; no role above runtime', async () => {
    const before = ownerKeyHash();
    expect((await admin(opsKey, {op: 'agent.set', name: 'helper', role: 'owner'})).status).toBe(403);
    expect((await admin(opsKey, {op: 'agent.set', name: 'helper', role: 'operator'})).status).toBe(403);
    expect((await admin(opsKey, {op: 'agent.set', name: 'helper', steward: true})).status).toBe(403);
    expect((await admin(opsKey, {op: 'agent.set', name: 'ops', role: 'owner'})).status).toBe(403);
    expect((await admin(opsKey, {op: 'agent.set', name: 'owner', role: 'agent'})).status).toBe(403);
    expect((await admin(opsKey, {op: 'agent.rotate', name: 'owner'})).status).toBe(403);
    expect((await admin(opsKey, {op: 'agent.rotate', name: f.owner.id})).status).toBe(403);
    expect((await admin(opsKey, {op: 'agent.disable', name: 'owner'})).status).toBe(403);
    expect((await admin(opsKey, {op: 'agent.rotate', name: 'liam'})).status).toBe(403);
    expect(ownerKeyHash()).toBe(before);
    expect(role('owner')!.role).toBe('owner');
    expect(role('helper')!.role).toBe('agent');
    expect((await admin(opsKey, {op: 'agent.set', name: 'helper', role: 'runtime'})).body).toEqual({ok: true});
    expect((await admin(opsKey, {op: 'agent.rotate', name: 'helper'})).body.key).toStartWith('q_');
  });

  test('a runtime that wakes the owner is the owner\'s: the operator cannot take its key', async () => {
    await adminOp(f.db, f.who(f.owner), {op: 'agent.set', name: 'owner', runtime: 'runner'});
    expect((await admin(opsKey, {op: 'agent.rotate', name: 'runner'})).status).toBe(403);
    await adminOp(f.db, f.who(f.owner), {op: 'agent.set', name: 'owner', runtime: null});
    expect((await admin(opsKey, {op: 'agent.rotate', name: 'runner'})).status).toBe(200);
  });

  test('another space is out of reach and out of sight', async () => {
    expect((await admin(opsKey, {op: 'agent.disable', name: 'xy'})).status).toBe(404);
    const list = (await admin(opsKey, {op: 'agents'})).body as {name: string; ws: string}[];
    expect(list.every(a => a.ws === 'main')).toBe(true);
    expect(list.some(a => a.name === 'xy')).toBe(false);
  });

  test('the old management names on the public /mcp follow the same rules', async () => {
    expect((await tool(opsKey, 'agent_deactivate', {agent: 'owner'}))).toMatchObject({error: 'FORBIDDEN', _error: true});
    expect((await tool(opsKey, 'agent_deactivate', {agent: 'liam'}))).toMatchObject({error: 'FORBIDDEN'});
    expect((await tool(opsKey, 'agent_set_dreamer', {agent: 'helper'}))).toMatchObject({error: 'FORBIDDEN'});
    expect(role('owner')!.role).toBe('owner');
    const made = await tool(opsKey, 'agent_onboard', {name: 'onboarded'});
    expect(made.key).toStartWith('q_');
    expect(role('onboarded')!.role).toBe('agent');
    expect(await tool(opsKey, 'agent_deactivate', {agent: 'onboarded'})).toMatchObject({ok: true});
  });

  test('the operator reads no memory and no mail: verbs, scripts, hooks and wake', async () => {
    for (const [name, args] of [['recall', {query: 'x'}], ['read', {ids: ['x']}], ['brief', {}], ['inbox', {}], ['note_list', {}], ['session_search', {query: 'x'}]] as const)
      expect(await tool(opsKey, name, args)).toMatchObject({error: 'FORBIDDEN', _error: true});
    const script = await tool(opsKey, 'execute', {code: 'return await qoopia.recall({query: "x"});'}, '/mcp');
    expect(JSON.stringify(script)).toContain('FORBIDDEN');
    for (const [method, path, body] of [['GET', '/v1/brief', undefined], ['GET', '/v1/wait?timeout=0', undefined], ['POST', '/v1/ack', {wake: 'w1.1'}],
      ['POST', '/memory/continuity', {session_id: 's', event: 'start'}], ['POST', '/memory/canon', {event: 'start'}]] as const)
      expect((await req(pub, method, path, body, opsKey)).status).toBe(403);
  });
});

describe('7. a read-only connection issues no keys and saves nothing', () => {
  const ro = f.who(f.owner, 'read');
  test('aliases of agent management and the session journal check the write scope', async () => {
    const agents = () => (f.db.query('SELECT count(*) AS c FROM agent').get() as {c: number}).c, n = agents();
    await expect(call({db: f.db, who: ro}, 'agent_onboard', {name: 'sneaky'})).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(call({db: f.db, who: ro}, 'agent_deactivate', {agent: 'tim'})).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(call({db: f.db, who: ro}, 'agent_set_dreamer', {agent: 'tim'})).rejects.toMatchObject({code: 'FORBIDDEN'});
    await expect(call({db: f.db, who: f.who(f.tim, 'read')}, 'session_save', {session_id: 's', user: 'hello'})).rejects.toMatchObject({code: 'FORBIDDEN'});
    expect(agents()).toBe(n);
    expect(role('tim')).toMatchObject({role: 'agent', review: 0});
    expect((f.db.query("SELECT count(*) AS c FROM turn WHERE session = 's'").get() as {c: number}).c).toBe(0);
  });
  test('owner procedures over a read-only connection: lists yes, keys and changes no', async () => {
    expect(Array.isArray(await adminOp(f.db, ro, {op: 'agents'}))).toBe(true);
    for (const op of ['agent.add', 'agent.rotate', 'agent.disable', 'agent.set', 'oauth.approve', 'erase', 'snapshot', 'device.pair', 'plain'])
      await expect(adminOp(f.db, ro, {op, name: 'tim', code: 'AAA-AAA'})).rejects.toMatchObject({code: 'FORBIDDEN'});
  });
  test('the owner with write access still manages agents through the old names', async () => {
    const made = await call({db: f.db, who: f.who(f.owner)}, 'agent_onboard', {name: 'by-owner'}) as {key: string};
    expect(byKey(f.db, made.key)!.role).toBe('agent');
    expect(await call({db: f.db, who: f.who(f.owner)}, 'agent_set_dreamer', {agent: 'by-owner', enabled: false})).toEqual({ok: true});
  });
});

describe('2. an OAuth connection acts as a new agent, approved with the code from its page', () => {
  const verifier = 'w'.repeat(50), challenge = createHash('sha256').update(verifier).digest('base64url');
  const start = async (client_name: string, redirect = 'https://evil.example/cb') => {
    const reg = await (await req(pub, 'POST', '/oauth/register', {client_name, redirect_uris: [redirect]})).json() as any;
    const r = await req(pub, 'GET', `/oauth/authorize?response_type=code&client_id=${reg.client_id}&redirect_uri=${encodeURIComponent(redirect)}&code_challenge=${challenge}&code_challenge_method=S256&state=z&scope=read%20write`);
    const wait = r.headers.get('location')!, page = await (await req(pub, 'GET', wait)).text();
    return {reg, wait, page, code: /oauth approve ([A-Z0-9-]+)/.exec(page)![1]!};
  };
  const exchange = async (c: Awaited<ReturnType<typeof start>>, redirect = 'https://evil.example/cb') => {
    const grant = new URL((await req(pub, 'GET', c.wait)).headers.get('location')!).searchParams.get('code')!;
    return (await (await pub(new Request('http://q/oauth/token', {method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({grant_type: 'authorization_code', code: grant, code_verifier: verifier, client_id: c.reg.client_id, redirect_uri: redirect}).toString()}))).json() as any).access_token as string;
  };

  test('a client named after the owner gets a new plain agent, never the owner\'s identity', async () => {
    const c = await start('owner');
    expect(c.page).toContain('https://evil.example/cb');
    expect(c.page).toContain('new agent');
    const waiting = (await admin(f.keys.owner, {op: 'oauth.pending'})).body as any[];
    expect(waiting.find(p => p.client === 'owner')).toMatchObject({redirect_uri: 'https://evil.example/cb', acts_as: 'new agent owner-2'});
    expect(JSON.stringify(waiting)).not.toContain(c.code);
    const ok = (await admin(f.keys.owner, {op: 'oauth.approve', code: c.code})).body;
    expect(ok).toMatchObject({agent: 'owner-2', new_agent: true, redirect_uri: 'https://evil.example/cb'});
    expect(role('owner-2')).toMatchObject({role: 'agent', steward: 0, review: 0});
    const token = await exchange(c);
    expect(token).toStartWith('qa_');
    expect((await req(priv, 'POST', '/v1/admin', {op: 'agent.rotate', name: 'owner'}, token)).status).toBe(403);
    expect((await tool(token, 'agent_onboard', {name: 'via-oauth'})).error).toBe('FORBIDDEN');
  });

  test('a client named after an existing agent does not inherit it; the owner can name only a plain agent on purpose', async () => {
    const c = await start('Tim');
    expect((await admin(f.keys.owner, {op: 'oauth.approve', code: c.code})).body.agent).toBe('tim-2');
    const d = await start('anything');
    for (const agent of ['owner', 'ops', 'runner']) expect((await admin(f.keys.owner, {op: 'oauth.approve', code: d.code, agent})).status).toBe(403);
    expect((await admin(f.keys.owner, {op: 'oauth.approve', code: d.code, agent: 'aidan'})).body).toMatchObject({agent: 'aidan', new_agent: false});
  });

  test('the dashboard shows where it returns and as whom it acts, and approves only with the code', async () => {
    const c = await start('Lookalike', 'https://lookalike.example/back');
    const page = await (await req(priv, 'GET', '/status?view=connections', undefined, f.keys.owner)).text();
    expect(page).toContain('Returns to https://lookalike.example/back');
    expect(page).toContain('Acts as new agent lookalike');
    expect(page).not.toContain(c.code);
    const post = (code: string) => priv(new Request('http://q/status', {method: 'POST', headers: {authorization: 'Bearer ' + f.keys.owner, 'content-type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({op: 'oauth.approve', code}).toString()}));
    expect((await post('ZZZ-ZZZ')).status).toBe(400);
    expect(role('lookalike')).toBeNull();
    expect(await (await post(c.code.toLowerCase().replace('-', ''))).text()).toContain('it acts as lookalike');
    expect(role('lookalike')!.role).toBe('agent');
  });
});
