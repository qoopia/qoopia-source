/** The HTTP surface: both lists, the handshake, aliases and REMOVED, the public listener's allow-list,
 * OAuth from registration to refresh replay, mail with wake and ack, the 5.0 hook adapter. */
import {afterAll, describe, expect, test} from 'bun:test';
import {createHash} from 'node:crypto';
import {handler, ROUTES} from '../../src/core/http.ts';
import {stopSandboxes} from '../../src/core/sandbox.ts';
import surface from '../../src/core/surface.json';
import {BUDGET} from '../gates/measure.ts';
import {fresh} from './helpers.ts';

const f = fresh();
afterAll(() => { stopSandboxes(); f.close(); });
const priv = handler(f.db, 'private'), pub = handler(f.db, 'public');
const req = (h: typeof priv, method: string, path: string, body?: unknown, key?: string | null, form = false) => h(new Request('http://q' + path, {method,
  headers: {...(key ? {authorization: 'Bearer ' + key} : {}), 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json'},
  body: body === undefined ? undefined : form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body)}));
let id = 0;
const rpc = async (method: string, params?: unknown, key: string | null = f.keys.tim, path = '/mcp', h = pub) => (await (await req(h, 'POST', path, {jsonrpc: '2.0', id: ++id, method, params}, key)).json()) as any;
const tool = async (name: string, args: unknown, key = f.keys.tim, path = '/mcp?codemode=off') => {
  const r = await rpc('tools/call', {name, arguments: args}, key, path);
  return {...JSON.parse(r.result.content[0].text), _error: !!r.result.isError};
};

describe('MCP', () => {
  test('one list per connection, constant bytes within budget', async () => {
    expect((await rpc('tools/list')).result.tools.map((t: any) => t.name)).toEqual(['execute', 'execute_write']);
    expect((await rpc('tools/list', {}, f.keys.tim, '/mcp?codemode=off')).result.tools.map((t: any) => t.name)).toEqual(['recall', 'read', 'remember', 'send', 'inbox', 'brief']);
    for (const s of [surface.script, surface.verbs]) {
      expect(Buffer.byteLength(JSON.stringify({tools: s.tools}))).toBeLessThanOrEqual(BUDGET.text.tools_list_bytes);
      expect(s.instructions.length).toBeLessThanOrEqual(BUDGET.text.instructions_chars);
    }
    const params = surface.verbs.tools.map(t => Object.keys(t.inputSchema.properties ?? {}).length);
    expect(params.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(BUDGET.tools.params_total);
    expect(Math.max(...params)).toBeLessThanOrEqual(BUDGET.tools.params_per_tool);
  });
  test('initialize negotiates the version and carries the instructions; no key is 401 with the resource address', async () => {
    const r = await rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 't', version: '1'}});
    expect(r.result.protocolVersion).toBe('2025-06-18');
    expect(r.result.instructions).toBe(surface.script.instructions);
    const anon = await req(pub, 'POST', '/mcp', {jsonrpc: '2.0', id: 1, method: 'tools/list'});
    expect(anon.status).toBe(401);
    expect(anon.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource');
    expect((await req(pub, 'POST', '/mcp', {jsonrpc: '2.0', method: 'notifications/initialized'}, f.keys.tim)).status).toBe(202);
    expect((await rpc('nope')).error.code).toBe(-32601);
  });
  test('verbs on both addresses; tolerant input; an alias answers in the new shape; removed names say where data went', async () => {
    const saved = await tool('remember', {content: 'Corsair backup at 05:15', subject_key: 'state/backup', priority: 'high'});
    expect(saved).toMatchObject({result: 'created', fixed: ['content->text', 'subject_key->key'], ignored: ['priority']});
    expect((await tool('note_get', {id: saved.id}, f.keys.tim, '/mcp')).fixed).toEqual(['note_get->read']);
    expect((await tool('note_create', {text: 'x', type: 'knowledge'})).fixed).toEqual(['note_create->remember']);
    const removed = await tool('skill_upsert', {});
    expect(removed).toMatchObject({error: 'REMOVED', _error: true});
    expect(removed.message).toContain('frozen 5.0 file');
    expect((await tool('remember', {content: 'a', text: 'b'})).error).toBe('INVALID_INPUT');
  });
  test('a script through tools/call', async () => {
    const r = await tool('execute', {code: 'return (await qoopia.recall({query: "backup"})).hits.length;'}, f.keys.tim, '/mcp');
    expect(r.result).toBeGreaterThan(0);
  });
});

describe('listeners', () => {
  test('the public listener serves only its group; admin exists only privately, and a key opens the dashboard only there', async () => {
    expect((await req(pub, 'POST', '/v1/admin', {op: 'agents'}, f.keys.owner)).status).toBe(404);
    const far = await req(pub, 'GET', '/status', undefined, f.keys.owner);
    expect(far.status).toBe(401);
    expect(await far.text()).toContain('name="code"');
    expect((await req(priv, 'POST', '/v1/admin', {op: 'agents'}, f.keys.tim)).status).toBe(403);
    expect((await req(priv, 'POST', '/v1/admin', {op: 'agents'}, f.keys.owner)).status).toBe(200);
    expect((await req(priv, 'GET', '/status', undefined, f.keys.owner)).status).toBe(200);
    expect(ROUTES.length).toBeLessThanOrEqual(BUDGET.http.routes);
  });
});

describe('OAuth', () => {
  test('register, wait for the owner, exchange with PKCE, refresh rotates, a replay revokes the family', async () => {
    const reg = await (await req(pub, 'POST', '/oauth/register', {client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/cb']})).json() as any;
    const verifier = 'v'.repeat(50), challenge = createHash('sha256').update(verifier).digest('base64url');
    const start = await req(pub, 'GET', `/oauth/authorize?response_type=code&client_id=${reg.client_id}&redirect_uri=${encodeURIComponent('https://chatgpt.com/cb')}&code_challenge=${challenge}&code_challenge_method=S256&state=s1&scope=read%20write`);
    const wait = start.headers.get('location')!, page = await (await req(pub, 'GET', wait)).text();
    const code = /oauth approve ([A-Z0-9-]+)/.exec(page)![1]!;
    expect(page).toContain('http-equiv="refresh"');
    expect((await (await req(priv, 'POST', '/v1/admin', {op: 'oauth.approve', code}, f.keys.owner)).json() as any).agent).toBe('chatgpt');
    const back = await req(pub, 'GET', wait);
    expect(back.status).toBe(302);
    const grant = new URL(back.headers.get('location')!).searchParams;
    expect(grant.get('state')).toBe('s1');
    const t1 = await (await req(pub, 'POST', '/oauth/token', {grant_type: 'authorization_code', code: grant.get('code')!, code_verifier: verifier, client_id: reg.client_id, redirect_uri: 'https://chatgpt.com/cb'}, null, true)).json() as any;
    expect(t1.access_token).toStartWith('qa_');
    expect((await rpc('tools/list', {}, t1.access_token)).result.tools.length).toBe(2);
    const t2 = await (await req(pub, 'POST', '/oauth/token', {grant_type: 'refresh_token', refresh_token: t1.refresh_token}, null, true)).json() as any;
    expect(t2.access_token).toBeDefined();
    expect((await req(pub, 'POST', '/oauth/token', {grant_type: 'refresh_token', refresh_token: t1.refresh_token}, null, true)).status).toBe(400);
    expect((await req(pub, 'POST', '/mcp', {jsonrpc: '2.0', id: 1, method: 'tools/list'}, t2.access_token)).status).toBe(401);
  });
});

describe('mail, wake and hooks', () => {
  test('send says what happens; a subscriber gets the wake with the text and acks it', async () => {
    const aidan = (await req(priv, 'POST', '/v1/admin', {op: 'agent.rotate', name: 'aidan'}, f.keys.owner).then(r => r.json()) as any).key;
    expect((await tool('send', {to: 'aidan', text: 'Check the stand'})).wake).toBe('queued');
    const w = await (await req(priv, 'GET', '/v1/wait?timeout=1', undefined, aidan)).json() as any;
    expect(w.wakes[0]).toMatchObject({agent: 'aidan', msgs: [expect.objectContaining({from: 'tim', text: 'Check the stand'})]});
    expect((await (await req(priv, 'POST', '/v1/ack', {wake: w.wakes[0].wake}, aidan)).json() as any).acked).toBe(1);
    expect((await tool('send', {to: 'aidan', text: 'Second'})).wake).toBe('live');
    const second = await (await req(priv, 'GET', '/v1/wait?timeout=1', undefined, aidan)).json() as any;
    await req(priv, 'POST', '/v1/ack', {wake: second.wakes[0].wake}, aidan);
    const late = req(priv, 'GET', '/v1/wait?timeout=5', undefined, aidan);
    await Bun.sleep(50);
    await tool('send', {to: 'aidan', text: 'Third'});
    expect(((await (await late).json()) as any).wakes[0].msgs.map((m: any) => m.text)).toContain('Third');
  });
  test('turns are taken with explicit refusals; brief and checkpoint for a hook', async () => {
    const r = await (await req(pub, 'POST', '/v1/turns', {session: 's9', project: 'q6', turns: [{uid: 'a', role: 'user', text: 'hi'}, {uid: 'b', role: 'tool', text: 'x'},
      {uid: 'c', role: 'assistant', text: 'y'.repeat(40000)}, {uid: 'd', role: 'assistant', text: 'data:image/png;base64,AAAA'}]}, f.keys.tim)).json() as any;
    expect(r.accepted).toEqual(['a']);
    expect(r.refused.map((x: any) => x.error)).toEqual(['ROLE', 'TOO_LARGE', 'BINARY']);
    expect((await req(pub, 'PUT', '/v1/checkpoint', {project: 'q6', text: 'Where I stopped: gates green'}, f.keys.tim)).status).toBe(200);
    const b = await (await req(pub, 'GET', '/v1/brief?project=q6&event=startup', undefined, f.keys.tim)).text();
    expect(b).toContain('[last] cp/q6');
    expect(b).toContain('Where I stopped');
    expect(b).toContain('[you] tim');
    expect(b.length).toBeLessThanOrEqual(BUDGET.text.brief_chars);
  });
  test('a 5.0 hook: turns in, the start block back in context', async () => {
    const r = await (await req(pub, 'POST', '/memory/continuity', {session_id: 'old-1', project: 'q6', runtime: 'claude_code', event: 'start',
      messages: [{id: 'm1', role: 'user', content: 'hello'}, {id: 'm2', role: 'tool', content: '{}'}]}, f.keys.tim)).json() as any;
    expect(r.accepted).toEqual(['m1', 'm2']);
    expect(r.context).toContain('[you] tim');
    expect((f.db.query("SELECT count(*) AS c FROM turn WHERE session = 'old-1'").get() as {c: number}).c).toBe(1);
  });
});

test('a fresh file: the socket adds the first owner and nothing else', async () => {
  const g = (await import('./helpers.ts')).fresh();
  g.db.run("UPDATE agent SET role = 'agent' WHERE role = 'owner'");
  const sock = handler(g.db, 'socket');
  const op = async (b: object) => (await sock(new Request('http://q/v1/admin', {method: 'POST', body: JSON.stringify(b)}))).json() as Promise<any>;
  expect((await op({op: 'agents'})).error).toBe('FORBIDDEN');
  expect((await op({op: 'agent.add', name: 'ada', role: 'owner'})).key).toStartWith('q_');
  expect(Array.isArray(await op({op: 'agents'}))).toBe(true);
  g.close();
});
