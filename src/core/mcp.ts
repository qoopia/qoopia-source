/** MCP over stateless Streamable HTTP: one route, POST /mcp, JSON responses, both handshake eras (with and
 * without initialize). A connection gets exactly one list: "script" by default, "verbs" with
 * ?codemode=off or when its scripts fail too often (plan §6). tools/call accepts every name on both. */
import type {DB} from './db.ts';
import {metaGet} from './db.ts';
import type {Who} from './agents.ts';
import {QError} from './errors.ts';
import {VERSION} from './version.ts';
import {call, tails} from './verbs.ts';
import {execute} from './sandbox.ts';
import surface from './surface.json';

export const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export type List = 'script' | 'verbs';
type Rpc = {jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, any>};

/** The list for a connection: an explicit address wins; else the fallback the server recorded for it. */
export function listFor(db: DB, who: Who | null, codemode: string | null): List {
  if (codemode === 'off') return 'verbs';
  if (codemode === 'on' || !who) return 'script';
  return metaGet(db, 'plain:' + who.agent.id) || (who.keyId && metaGet(db, 'plain:' + who.keyId)) ? 'verbs' : 'script';
}
const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

async function tool(db: DB, who: Who, name: string, args: Record<string, unknown>) {
  try {
    if (name === 'execute' || name === 'execute_write' || name === 'qoopia_execute') {
      const a = {code: args.code ?? args.script ?? args.js ?? args.source, input: args.input ?? args.data ?? args.args};
      return {content: [{type: 'text', text: text(await execute(db, who, a, name === 'execute_write'))}]};
    }
    const out = await call({db, who}, name, args);
    const body = typeof out === 'string' ? out : {...(out as object), ...tails(db, who)};
    return {content: [{type: 'text', text: text(body)}]};
  } catch (e) {
    const q = e instanceof QError ? e : new QError('INTERNAL', 'the server failed on this call; it is logged');
    if (!(e instanceof QError)) console.error('tool failed', name, e);
    return {content: [{type: 'text', text: JSON.stringify(q)}], isError: true};
  }
}

async function one(db: DB, who: Who, list: List, m: Rpc): Promise<object | null> {
  const ok = (result: object) => ({jsonrpc: '2.0', id: m.id ?? null, result});
  const err = (code: number, message: string) => ({jsonrpc: '2.0', id: m.id ?? null, error: {code, message}});
  if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err(-32600, 'Invalid Request');
  if (m.id === undefined) return null; // a notification: accepted, no answer
  const s = surface[list];
  switch (m.method) {
    case 'initialize': {
      const asked = String(m.params?.protocolVersion ?? '');
      return ok({protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: {tools: {listChanged: false}},
        serverInfo: {name: 'qoopia', version: VERSION}, instructions: s.instructions});
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({tools: s.tools});
    case 'tools/call': {
      const name = m.params?.name, args = m.params?.arguments ?? {};
      if (typeof name !== 'string') return err(-32602, 'params.name is required');
      if (typeof args !== 'object' || Array.isArray(args)) return err(-32602, 'params.arguments must be an object');
      return ok(await tool(db, who, name, args));
    }
    default: return err(-32601, `Method not found: ${m.method}`);
  }
}
/** The body of POST /mcp for an authenticated caller. */
export async function mcp(db: DB, who: Who, list: List, body: unknown): Promise<Response> {
  const headers = {'content-type': 'application/json', 'cache-control': 'no-store'};
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(m => one(db, who, list, m)))).filter(Boolean);
    return out.length ? new Response(JSON.stringify(out), {headers}) : new Response(null, {status: 202});
  }
  const out = await one(db, who, list, body as Rpc);
  return out ? new Response(JSON.stringify(out), {headers}) : new Response(null, {status: 202});
}
