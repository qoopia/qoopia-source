/** OAuth 2.1 for chat connectors (plan §10): dynamic registration, authorization code with PKCE S256,
 * rotating refresh tokens, tokens stored as SHA-256 only (the 5.0.x formula, so live grants moved).
 * Consent is given only from the private side: `qoopia oauth approve <code>` or the owner's dashboard, always with
 * the code the request page shows (whoever started the connection sees it; the dashboard does not), and the
 * connection then acts as a new agent with the role `agent` — never as the owner or an agent it names itself. */
import type {DB} from './db.ts';
import {type Agent, type Who, addAgent, byN, find} from './agents.ts';
import {fail} from './errors.ts';
import {hex, sha256} from './hash.ts';
import {config} from './config.ts';

const TTL = {code: 600_000, access: 3600_000, refresh: 90 * 86400e3, request: 900_000};
const tok = (prefix: string) => prefix + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const h = (t: string) => hex(sha256(t));
const scopeOf = (s: unknown) => (/\b(?:mcp:)?write\b|mcp:admin/.test(String(s ?? 'write')) || !s ? 'read write' : 'read');
type Pending = {code: string; client: string; name: string; redirect: string; challenge: string; state: string; scope: string; expires: number; grant?: string};
const pending = new Map<string, Pending>();

export const base = (req: Request) => config.publicUrl || new URL(req.url).origin;
export const resourceMeta = (req: Request) => ({resource: base(req) + '/mcp', authorization_servers: [base(req)], scopes_supported: ['read', 'write'], bearer_methods_supported: ['header']});
export const serverMeta = (req: Request) => {
  const b = base(req);
  return {issuer: b, authorization_endpoint: b + '/oauth/authorize', token_endpoint: b + '/oauth/token', registration_endpoint: b + '/oauth/register',
    revocation_endpoint: b + '/oauth/revoke', response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'], scopes_supported: ['read', 'write']};
};
const oerr = (error: string, description: string, status = 400) => Response.json({error, error_description: description}, {status, headers: {'cache-control': 'no-store'}});

export function register(db: DB, b: any) {
  const uris = Array.isArray(b?.redirect_uris) ? b.redirect_uris.filter((u: unknown) => typeof u === 'string' && /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(u)) : [];
  if (!uris.length || uris.length > 10) return oerr('invalid_redirect_uri', 'redirect_uris: one to ten https addresses');
  if ((db.query('SELECT count(*) AS c FROM oauth_client WHERE approved IS NULL').get() as {c: number}).c > 200) return oerr('temporarily_unavailable', 'too many unapproved clients', 503);
  const id = 'qc-' + crypto.randomUUID(), name = String(b?.client_name ?? 'client').slice(0, 80), now = Date.now();
  db.run('INSERT INTO oauth_client(id, name, redirect_uris, created) VALUES (?,?,?,?)', [id, name, JSON.stringify(uris), now]);
  return Response.json({client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'], client_id_issued_at: Math.floor(now / 1000)}, {status: 201});
}

const page = (title: string, body: string) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title><body style="font:16px system-ui;max-width:34rem;margin:3rem auto;padding:0 1rem">${body}</body>`, {headers: {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'}});
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** GET /oauth/authorize: a request waits for the owner's approval on a page that reloads itself; once
 * approved, the reload redirects to the client with the code. No script on the page. */
export function authorize(db: DB, url: URL) {
  const q = url.searchParams, rid = q.get('request');
  if (rid) {
    const p = pending.get(rid);
    if (!p || p.expires < Date.now()) return page('Qoopia', '<p>The request expired. Start the connection again.</p>');
    if (!p.grant) return page('Connect to Qoopia', `<meta http-equiv="refresh" content="2"><h2>Connect ${esc(p.name)} to Qoopia</h2>
<p>It returns to <b>${esc(p.redirect)}</b> and acts as a new agent of its own (${esc(p.scope)}). The owner of this Qoopia approves it with this code
on their machine:</p><pre style="font-size:1.4rem;padding:1rem;background:#f3f3f3">qoopia oauth approve ${p.code}</pre>
<p>or by entering <b>${p.code}</b> in the dashboard, Connections. Approve only a connection you started yourself. This page continues by itself.</p>`);
    pending.delete(rid);
    const to = new URL(p.redirect);
    to.searchParams.set('code', p.grant);
    if (p.state) to.searchParams.set('state', p.state);
    return Response.redirect(to.href, 302);
  }
  const client = db.query('SELECT * FROM oauth_client WHERE id = ?').get(q.get('client_id') ?? '') as {id: string; name: string; redirect_uris: string} | null;
  const redirect = q.get('redirect_uri') ?? '';
  if (!client || !(JSON.parse(client.redirect_uris) as string[]).includes(redirect)) return page('Qoopia', '<p>Unknown client or redirect address.</p>');
  if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return page('Qoopia', '<p>This client must use PKCE (S256).</p>');
  for (const [k, v] of pending) if (v.expires < Date.now()) pending.delete(k);
  if (pending.size > 50) return page('Qoopia', '<p>Too many waiting requests; try again in a few minutes.</p>');
  const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('').replace(/^(...)/, '$1-');
  const id = crypto.randomUUID();
  pending.set(id, {code, client: client.id, name: client.name, redirect, challenge: q.get('code_challenge')!, state: q.get('state') ?? '', scope: scopeOf(q.get('scope')), expires: Date.now() + TTL.request});
  return Response.redirect(`${url.pathname}?request=${id}`, 302);
}
/** A name for the new agent of a connection: the client's name made safe, `-2`, `-3`… when it is taken. */
export function agentNameFor(db: DB, ws: string, client: string) {
  const base = client.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'connector';
  let name = base;
  for (let i = 2; find(db, ws, name); i++) name = `${base}-${i}`;
  return name;
}
/** Waiting requests as the owner sees them: who asks, where it returns, as whom it will act. The code is not here:
 * it is on the request page, and approving needs it. */
export const pendingList = (db: DB, ws: string) => [...pending.values()].filter(p => !p.grant && p.expires > Date.now())
  .map(p => ({client: p.name, redirect_uri: p.redirect, scope: p.scope, acts_as: `new agent ${agentNameFor(db, ws, p.name)}`}));
const norm = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The owner approves a waiting request by its code. The connection acts as a new agent with the role `agent`;
 * the owner may name it, or name an existing plain agent on purpose — never the owner, an operator or a runtime. */
export function approve(db: DB, code: string, ws: string, agentName?: string) {
  const p = [...pending.values()].find(x => norm(x.code) === norm(code) && norm(code).length === 6 && !x.grant && x.expires > Date.now());
  if (!p) fail('NOT_FOUND', 'no waiting request with this code (they last 15 minutes); the code is on the page of the app that connects');
  const named = typeof agentName === 'string' && agentName.trim() ? find(db, ws, agentName.trim()) : null;
  if (named && named.role !== 'agent') fail('FORBIDDEN', `${named.name} is ${named.role === 'owner' ? 'the owner' : 'an ' + named.role}; a connection acts only as an agent with the role agent`);
  const agent: Agent = named ?? addAgent(db, {name: typeof agentName === 'string' && agentName.trim() ? agentName.trim() : agentNameFor(db, ws, p!.name), ws}).agent;
  const grant = tok('qc_');
  db.run('INSERT INTO oauth_token(hash, kind, agent, client, scope, challenge, redirect_uri, expires) VALUES (?,?,?,?,?,?,?,?)',
    [h(grant), 'code', agent.n, p!.client, p!.scope, p!.challenge, p!.redirect, Date.now() + TTL.code]);
  db.run('UPDATE oauth_client SET approved = coalesce(approved, ?) WHERE id = ?', [Date.now(), p!.client]);
  p!.grant = grant;
  return {agent: agent.name, client: p!.name, redirect_uri: p!.redirect, scope: p!.scope, new_agent: !named};
}

function issue(db: DB, agent: number, client: string, scope: string, family: string) {
  const access = tok('qa_'), refresh = tok('qr_'), now = Date.now();
  db.run('INSERT INTO oauth_token(hash, kind, agent, client, scope, family, expires) VALUES (?,?,?,?,?,?,?)', [h(access), 'access', agent, client, scope, family, now + TTL.access]);
  db.run('INSERT INTO oauth_token(hash, kind, agent, client, scope, family, expires) VALUES (?,?,?,?,?,?,?)', [h(refresh), 'refresh', agent, client, scope, family, now + TTL.refresh]);
  return Response.json({access_token: access, token_type: 'Bearer', expires_in: TTL.access / 1000, refresh_token: refresh, scope},
    {headers: {'cache-control': 'no-store', pragma: 'no-cache'}});
}
type Tok = {hash: string; kind: string; agent: number; client: string; scope: string; family: string | null; challenge: string | null; redirect_uri: string | null; expires: number; revoked: number | null};
/** POST /oauth/token. A reused refresh token revokes its whole family. */
export function token(db: DB, f: Record<string, string>) {
  const now = Date.now();
  if (f.grant_type === 'authorization_code') {
    const c = db.query("SELECT * FROM oauth_token WHERE hash = ? AND kind = 'code'").get(h(f.code ?? '')) as Tok | null;
    if (!c || c.revoked || c.expires < now) return oerr('invalid_grant', 'unknown or expired code');
    if (f.client_id && f.client_id !== c.client) return oerr('invalid_grant', 'code issued to another client');
    if (f.redirect_uri && f.redirect_uri !== c.redirect_uri) return oerr('invalid_grant', 'redirect_uri does not match');
    if (!f.code_verifier || Buffer.from(sha256(f.code_verifier)).toString('base64url') !== c.challenge) return oerr('invalid_grant', 'PKCE verification failed');
    db.run('UPDATE oauth_token SET revoked = ? WHERE hash = ?', [now, c.hash]);
    return issue(db, c.agent, c.client, c.scope, crypto.randomUUID());
  }
  if (f.grant_type === 'refresh_token') {
    const r = db.query("SELECT * FROM oauth_token WHERE hash = ? AND kind = 'refresh'").get(h(f.refresh_token ?? '')) as Tok | null;
    if (!r || r.expires < now) return oerr('invalid_grant', 'unknown or expired refresh token');
    if (f.client_id && f.client_id !== r.client) return oerr('invalid_grant', 'token issued to another client');
    if (r.revoked) {
      db.run('UPDATE oauth_token SET revoked = ? WHERE revoked IS NULL AND (family = ? OR (family IS NULL AND hash = ?))', [now, r.family ?? '', r.hash]);
      return oerr('invalid_grant', 'refresh token already used; connect again');
    }
    db.run('UPDATE oauth_token SET revoked = ? WHERE hash = ?', [now, r.hash]);
    return issue(db, r.agent, r.client, r.scope, r.family ?? crypto.randomUUID());
  }
  return oerr('unsupported_grant_type', 'authorization_code or refresh_token');
}
export function revoke(db: DB, f: Record<string, string>) {
  const r = db.query('SELECT family, hash FROM oauth_token WHERE hash = ?').get(h(f.token ?? '')) as {family: string | null; hash: string} | null;
  if (r) db.run('UPDATE oauth_token SET revoked = ? WHERE revoked IS NULL AND (hash = ? OR family = ?)', [Date.now(), r.hash, r.family ?? '']);
  return new Response(null, {status: 200});
}
/** The caller of a bearer OAuth access token, or null. */
export function byToken(db: DB, t: string): Who | null {
  const r = db.query("SELECT * FROM oauth_token WHERE hash = ? AND kind = 'access' AND revoked IS NULL AND expires > ?").get(h(t), Date.now()) as Tok | null;
  const a = r && byN(db, r.agent);
  if (!r || !a || a.disabled) return null;
  return {agent: a, via: 'mcp', auth: 'oauth', scope: r.scope.includes('write') ? 'write' : 'read', keyId: r.client};
}
