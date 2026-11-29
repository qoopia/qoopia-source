/** The owner's dashboard: a device joins once with a code and keeps a cookie that only this page accepts; every
 * section renders; letters show in full and escaped; actions come only from the page itself. Synthetic only. */
import {afterAll, expect, test} from 'bun:test';
import {adminOp} from '../../src/core/admin.ts';
import {handler} from '../../src/core/http.ts';
import {send} from '../../src/core/mail.ts';
import {remember} from '../../src/core/notes.ts';
import {fresh} from './helpers.ts';

const f = fresh();
afterAll(f.close);
const priv = handler(f.db, 'private'), pub = handler(f.db, 'public');
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)', here = 'https://home.example.ts.net:8443';
const get = (path: string, headers: Record<string, string> = {}) => priv(new Request('http://127.0.0.1:3738' + path, {headers}));
const post = (fields: Record<string, string>, headers: Record<string, string>) =>
  priv(new Request('http://127.0.0.1:3738/status', {method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded', ...headers}, body: new URLSearchParams(fields).toString()}));
const first = send(f.db, f.who(f.tim), {to: 'aidan', text: 'Gates are green\n<script>alert(1)</script> see the report'}) as {id: string; thread: string};
send(f.db, f.who(f.aidan), {to: 'tim', text: 'Thanks, merging', re: first.id});
remember(f.db, f.who(f.tim), {text: 'The release checklist lives in docs', key: 'release.checklist'});
const code = async () => (await adminOp(f.db, f.who(f.owner), {op: 'device.pair'}) as {code: string}).code;
let jar: Record<string, string> = {};

test('without a key or cookie the page asks for a code; / leads to it', async () => {
  const r = await get('/status');
  expect(r.status).toBe(401);
  expect(await r.text()).toContain('name="code"');
  expect((await get('/')).headers.get('location')).toBe('/status');
  // the 5.0 address (the App Store iPhone app opens it) leads to the same page, on both listeners
  expect((await get('/dashboard')).headers.get('location')).toBe('/status');
  expect((await pub(new Request('https://c-0123456789abcdef.qoopia.example/dashboard'))).headers.get('location')).toBe('/status');
});

test('a code joins a phone once; the same device with a new code stays one device', async () => {
  const c = await code();
  const r = await get('/status?code=' + c.toLowerCase(), {'user-agent': iphone, 'x-forwarded-proto': 'https'});
  expect(r.status).toBe(303);
  const cookie = r.headers.get('set-cookie')!;
  expect(cookie).toMatch(/^qk=\S+; Path=\/status; Max-Age=\d+; HttpOnly; SameSite=Strict; Secure$/);
  jar = {cookie: cookie.split(';')[0]!, origin: here, 'x-forwarded-host': 'home.example.ts.net:8443'};
  expect((await get('/status?code=' + c, {'user-agent': iphone})).status).toBe(403);
  const again = await get('/status?code=' + await code(), {...jar, 'user-agent': iphone});
  expect(again.status).toBe(303);
  expect(again.headers.get('set-cookie')).toBeNull();
  expect(f.db.query("SELECT count(*) AS c FROM agent WHERE name LIKE 'iPhone %'").get()).toEqual({c: 1});
});

test('every section renders; letters are whole and escaped', async () => {
  for (const v of ['overview', 'agents', 'agentcomm', 'memory', 'sessions', 'connections', 'devices']) expect((await get('/status?view=' + v, jar)).status).toBe(200);
  expect(await (await get('/status?view=agents', jar)).text()).toContain('tim');
  expect(await (await get('/status?view=agents&agent=tim&tab=notes', jar)).text()).toContain('release.checklist');
  expect(await (await get('/status?view=agentcomm', jar)).text()).toMatch(/tim and aidan|aidan and tim/);
  const thread = await (await get(`/status?view=agentcomm&pair=${f.tim.id}~${f.aidan.id}`, jar)).text();
  expect(thread).toContain('Thanks, merging');
  expect(thread.indexOf('Thanks, merging')).toBeLessThan(thread.indexOf('Gates are green'));
  expect(thread).toContain('class="up"');
  expect(thread).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
  expect(thread).not.toContain('<script>alert');
  expect(await (await get('/status?view=memory&q=checklist', jar)).text()).toContain('release.checklist');
});

test('actions come only from the page itself, and the cookie opens nothing else', async () => {
  const ok = await post({op: 'agent.add', name: 'scout'}, jar);
  expect(ok.status).toBe(200);
  expect(await ok.text()).toMatch(/Agent created: scout[\s\S]*q_/);
  expect((await post({op: 'agent.add', name: 'scout2'}, {...jar, origin: 'https://evil.example'})).status).toBe(403);
  expect((await post({op: 'agent.add', name: 'scout3'}, {cookie: jar.cookie!})).status).toBe(403);
  expect((await post({op: 'erase', ref: 'x'}, jar)).status).toBe(400);
  expect((await post({op: 'agent.add', name: 'scout4'}, {origin: here, 'x-forwarded-host': jar['x-forwarded-host']!})).status).toBe(401);
  const admin = await priv(new Request('http://127.0.0.1:3738/v1/admin', {method: 'POST', headers: {cookie: jar.cookie!}, body: '{"op":"status"}'}));
  expect(admin.status).toBe(401);
});

test('only the owner sees the page; codes are the owner’s; twenty wrong codes void the rest', async () => {
  expect((await get('/status', {authorization: 'Bearer ' + f.keys.tim})).status).toBe(403);
  await expect(adminOp(f.db, f.who(f.tim), {op: 'device.pair'})).rejects.toThrow();
  const c = await code();
  for (let i = 0; i < 20; i++) await get('/status?code=WRONG-' + i);
  expect((await get('/status?code=' + c)).status).toBe(403);
});

test('the font is served once and cached for a year; every page is self-contained HTML', async () => {
  const font = await get('/status/manrope.woff2');
  expect(font.status).toBe(200);
  expect(font.headers.get('cache-control')).toContain('immutable');
  expect((await font.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
  const page = await (await get('/status', jar)).text();
  expect(page).toContain('<nav class="tabbar"');
  expect(page).not.toMatch(/—/);
});

test('conversations are an archive: no read marks anywhere, and any conversation is found by words or an agent', async () => {
  for (const v of ['overview', 'agentcomm', 'agents']) expect(await (await get('/status?view=' + v, jar)).text()).not.toMatch(/unread/i);
  expect(await (await get(`/status?view=agentcomm&pair=${f.tim.id}~${f.aidan.id}`, jar)).text()).not.toMatch(/unread|Read /);
  expect(await (await get('/status?view=agentcomm&q=merging', jar)).text()).toMatch(/tim and aidan|aidan and tim/);
  expect(await (await get('/status?view=agentcomm&q=aidan', jar)).text()).toMatch(/tim and aidan|aidan and tim/);
  expect(await (await get('/status?view=agentcomm&q=' + encodeURIComponent('50%_off'), jar)).text()).toContain('Nothing found');
});

test('on the public address only a device opens the page: a code, then its cookie; never a key', async () => {
  const at = 'https://c-0123456789abcdef.qoopia.example';
  const pget = (path: string, headers: Record<string, string> = {}) => pub(new Request(at + path, {headers: {'x-forwarded-proto': 'https', ...headers}}));
  expect((await pget('/status')).status).toBe(401);
  expect((await pget('/status', {authorization: 'Bearer ' + f.keys.owner})).status).toBe(401);
  expect((await pget('/')).status).toBe(404);
  expect((await pub(new Request(at + '/v1/admin', {method: 'POST', headers: {authorization: 'Bearer ' + f.keys.owner}, body: '{"op":"status"}'}))).status).toBe(404);
  const r = await pget('/status?code=' + await code(), {'user-agent': iphone});
  expect(r.status).toBe(303);
  const cookie = r.headers.get('set-cookie')!;
  expect(cookie).toContain('; Secure');
  const phone = {cookie: cookie.split(';')[0]!};
  expect(await (await pget('/status?view=agentcomm', phone)).text()).toMatch(/tim and aidan|aidan and tim/);
  const send = (headers: Record<string, string>) => pub(new Request(at + '/status', {method: 'POST', headers: {'content-type': 'application/x-www-form-urlencoded', ...headers}, body: 'op=agent.add&name=phone-made'}));
  expect((await send({...phone, origin: at})).status).toBe(200);
  expect((await send({...phone, origin: 'https://evil.example'})).status).toBe(403);
  expect((await send({authorization: 'Bearer ' + f.keys.owner, origin: at})).status).toBe(401);
});
