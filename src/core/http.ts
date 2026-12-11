/** HTTP: one route table, two listeners and the CLI socket (plan §4). The public listener answers only
 * its group of paths; everything else exists only on loopback and the socket. */
import type {DB} from './db.ts';
import {type Who, byKey, byN, keyHash, mustUseMemory, mustWrite} from './agents.ts';
import {QError, status} from './errors.ts';
import {RELEASE_SHA, VERSION} from './version.ts';
import {listFor, mcp} from './mcp.ts';
import {authorize, byToken, register, resourceMeta, revoke, serverMeta, token} from './oauth.ts';
import {brief, type BriefEvent} from './brief.ts';
import {remember} from './notes.ts';
import {actingFor, addTurns} from './turns.ts';
import {ack, wait} from './mail.ts';
import {adminOp} from './admin.ts';
import {statusRoute} from './status.ts';
import {legacyCanon, legacyContinuity} from './legacy.ts';
import {embedderOk} from './embed.ts';

export type Side = 'private' | 'public' | 'socket';
type Ctx = {db: DB; req: Request; url: URL; who: Who | null; side: Side; body: () => Promise<any>};
type Handler = (c: Ctx) => Response | Promise<Response>;
const json = (v: unknown, s = 200) => Response.json(v, {status: s, headers: {'cache-control': 'no-store'}});
const need = (c: Ctx): Who => {
  if (!c.who) throw new QError('UNAUTHENTICATED', 'a key is required: Authorization: Bearer <key>');
  return c.who;
};
/** A caller of memory or mail: an operator manages agents only. */
const mem = (c: Ctx): Who => { const who = need(c); mustUseMemory(who); return who; };
const as = (c: Ctx, name: unknown): Who => {
  const who = mem(c);
  return {...who, agent: actingFor(c.db, who, typeof name === 'string' ? name : undefined)};
};
/** [method, path, public?, handler] — the whole HTTP surface (budget: ≤ 26 routes). */
export const ROUTES: [string, string, boolean, Handler][] = [
  ['POST', '/mcp', true, async c => mcp(c.db, need(c), listFor(c.db, c.who, c.url.searchParams.get('codemode')), await c.body())],
  ['GET', '/mcp', true, () => new Response(null, {status: 405, headers: {allow: 'POST'}})],
  ['GET', '/health', true, c => json({ok: true, status: 'ready', version: VERSION, release_sha: RELEASE_SHA,
    schema_version: Number((c.db.query("SELECT v FROM meta WHERE k = 'schema'").get() as {v: string}).v), checks: {storage: 'ok'}})],
  ['GET', '/.well-known/oauth-protected-resource', true, c => json(resourceMeta(c.req))],
  ['GET', '/.well-known/oauth-authorization-server', true, c => json(serverMeta(c.req))],
  ['POST', '/oauth/register', true, async c => register(c.db, await c.body())],
  ['GET', '/oauth/authorize', true, c => authorize(c.db, c.url)],
  ['POST', '/oauth/token', true, async c => token(c.db, await c.body())],
  ['POST', '/oauth/revoke', true, async c => revoke(c.db, await c.body())],
  ['GET', '/v1/brief', true, c => {
    const q = c.url.searchParams, who = as(c, q.get('agent'));
    return new Response(brief(c.db, who.agent, {event: (q.get('event') ?? 'startup') as BriefEvent, project: q.get('project') ?? undefined, session: q.get('session') ?? undefined}),
      {headers: {'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store'}});
  }],
  ['PUT', '/v1/checkpoint', true, async c => {
    const b = await c.body(), who = as(c, b?.agent);
    if (typeof b?.project !== 'string' || typeof b?.text !== 'string') throw new QError('INVALID_INPUT', 'project and text are required');
    return json(remember(c.db, who, {key: 'cp/' + b.project.slice(0, 190), kind: 'checkpoint', text: b.text, meta: {project: b.project}}));
  }],
  ['POST', '/v1/turns', true, async c => { const b = await c.body(); mustWrite(need(c)); return json(addTurns(c.db, need(c), b)); }],
  ['GET', '/v1/wait', true, async c => json(await wait(c.db, mem(c), Math.min(Number(c.url.searchParams.get('timeout') ?? 50) || 0, 50)))],
  ['POST', '/v1/ack', true, async c => json(ack(c.db, mem(c), (await c.body())?.wake))],
  ['POST', '/memory/continuity', true, async c => json(legacyContinuity(c.db, mem(c), await c.body()))],
  ['POST', '/memory/canon', true, async c => json(legacyCanon(c.db, mem(c), await c.body()))],
  ['POST', '/v1/admin', false, async c => json(await adminOp(c.db, need(c), await c.body()))],
  // The owner's dashboard: on the public address too, so a phone reaches a home computer — there only a device
  // (a one-time code, then its cookie) opens it, never a key.
  ['GET', '/status', true, c => statusRoute(c.db, c.req, c.url, c.side === 'public' ? null : c.who, c.body)],
  ['POST', '/status', true, c => statusRoute(c.db, c.req, c.url, c.side === 'public' ? null : c.who, c.body)],
  ['GET', '/status/manrope.woff2', true, c => statusRoute(c.db, c.req, c.url, null, c.body)],
  ['GET', '/', false, () => new Response(null, {status: 302, headers: {location: '/status'}})],
  // The 5.0 dashboard's address: the App Store iPhone app and old bookmarks open it; it is /status now.
  ['GET', '/dashboard', true, () => new Response(null, {status: 302, headers: {location: '/status'}})],
  ['GET', '/ready', false, c => {
    const schema = Number((c.db.query("SELECT v FROM meta WHERE k = 'schema'").get() as {v: string}).v);
    return json({status: 'ready', version: VERSION, release_sha: RELEASE_SHA, schema_version: schema, checks: {storage: 'ok', schema: 'ok'}, embedder: embedderOk() ? 'ok' : 'unavailable'});
  }],
];

const LIMIT = 1 << 20;
/** The caller of a request: an OAuth access token, an agent key, or the owner on the CLI socket. */
function caller(db: DB, req: Request, side: Side): Who | null {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '');
  if (m) {
    const o = byToken(db, m[1]!);
    if (o) return o;
    const a = byKey(db, m[1]!);
    return a ? {agent: a, via: 'mcp', auth: 'key', scope: 'write', keyId: keyHash(m[1]!).slice(0, 8)} : null;
  }
  if (side === 'socket') {
    const owner = db.query("SELECT n FROM agent WHERE role = 'owner' AND disabled IS NULL ORDER BY n LIMIT 1").get() as {n: number} | null;
    // A fresh file has no owner yet: the socket may then do one thing, add the owner.
    const boot = {n: 0, id: '', name: 'bootstrap', ws: 'main', role: 'owner', steward: 0, review: 0, runtime: null, key_hash: null, prev_hash: null, prev_until: null, created: 0, seen: null, waited: null, briefed: null, disabled: null} as const;
    return {agent: owner ? byN(db, owner.n)! : {...boot}, via: 'cli', auth: 'local', scope: 'write', keyId: null};
  }
  return null;
}
export function handler(db: DB, side: Side) {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url), origin = req.headers.get('origin');
    // DNS rebinding: a browser page may reach the private listener under a foreign name; only loopback pages may call it.
    // The dashboard (/status) checks its own: same-origin POSTs with its host-only SameSite=Strict cookie.
    if (side === 'private' && origin && url.pathname !== '/status' && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) return json({error: 'FORBIDDEN', message: 'foreign origin'}, 403);
    const path = url.pathname.startsWith('/.well-known/oauth-protected-resource') ? '/.well-known/oauth-protected-resource'
      : url.pathname.startsWith('/.well-known/oauth-authorization-server') ? '/.well-known/oauth-authorization-server' : url.pathname.replace(/\/+$/, '') || '/';
    const route = ROUTES.find(r => r[1] === path && r[0] === req.method && (side !== 'public' || r[2]));
    if (!route) return json({error: 'NOT_FOUND', message: 'no such route here'}, ROUTES.some(r => r[1] === path && (side !== 'public' || r[2])) ? 405 : 404);
    const who = caller(db, req, side);
    const body = async () => {
      const len = Number(req.headers.get('content-length') ?? 0);
      if (len > LIMIT) throw new QError('TOO_LARGE', `request bodies hold up to ${LIMIT} bytes`);
      const text = await req.text();
      if (text.length > LIMIT) throw new QError('TOO_LARGE', `request bodies hold up to ${LIMIT} bytes`);
      if ((req.headers.get('content-type') ?? '').includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
      try { return text ? JSON.parse(text) : {}; } catch { throw new QError('INVALID_INPUT', 'the body is not JSON'); }
    };
    try {
      if (who) who.via = path === '/mcp' ? 'mcp' : side === 'socket' ? 'cli' : 'http';
      return await route[3]({db, req, url, who, side, body});
    } catch (e) {
      const q = e instanceof QError ? e : new QError('INTERNAL', 'the server failed; it is logged');
      if (!(e instanceof QError)) console.error(req.method, path, e);
      const headers: Record<string, string> = {'cache-control': 'no-store'};
      if (q.code === 'UNAUTHENTICATED') headers['www-authenticate'] = `Bearer resource_metadata="${resourceMeta(req).resource.replace(/\/mcp$/, '')}/.well-known/oauth-protected-resource"`;
      return Response.json(q, {status: q.code === 'INTERNAL' ? 500 : status(q.code), headers});
    }
  };
}
