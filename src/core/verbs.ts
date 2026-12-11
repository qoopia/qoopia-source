/** Six verbs, one dispatcher: the same handler serves a verb on /mcp?codemode=off, a function in the
 * sandbox and a call from the ULUSSIA broker. Old names are aliases for 12 months after the public
 * release; names without a replacement answer REMOVED and say where their data went (plan §6А). */
import type {DB} from './db.ts';
import {type Who, addAgent, disable, find, mayManage, mustManage, mustUseMemory, mustWrite, names} from './agents.ts';
import {QError, fail} from './errors.ts';
import {normalize} from './input.ts';
import {read, remember} from './notes.ts';
import {recall} from './search.ts';
import {inbox, markRead, send} from './mail.ts';
import {brief} from './brief.ts';
import {addTurns, readSession} from './turns.ts';

export const VERBS = ['recall', 'read', 'remember', 'send', 'inbox', 'brief'];
export const WRITES = new Set(['remember', 'send']);
/** Aliases live until this day (12 months after the public 6.0.0 release); a test fails after it. */
export const ALIASES_UNTIL = '2027-12-31';
type Args = Record<string, any>;
/** Everything the agent sent goes on to the verb, whose tolerant input knows the old parameter names
 * (content, body, title, to_agent, subject_key, metadata, session_id…); a map only adds what an old
 * name meant beyond that and drops the keys it consumed. */
const drop = (a: Args, ...keys: string[]) => Object.fromEntries(Object.entries(a).filter(([k]) => !keys.includes(k)));
const archive = (a: Args) => ({id: a.id, meta: {status: 'archived'}});
const typed = (a: Args) => ({...drop(a, 'type', 'visibility', 'tags'), tags: [...(Array.isArray(a.tags) ? a.tags : []), ...(a.type && a.type !== 'rule' ? ['type:' + a.type] : [])],
  ...(a.type === 'rule' ? {kind: 'rule'} : {}), ...(a.visibility === 'private' ? {private: true} : {})});
const opening = (a: Args, head: string | undefined, body: unknown) => (head ? {...drop(a, 'topic', 'message', 'body', 'text', 'content'), text: body ? `${head}\n\n${body}` : head} : a);
export const ALIASES: Record<string, [string, (a: Args) => Args]> = {
  note_create: ['remember', typed],
  note_get: ['read', a => ({...drop(a, 'id'), ids: a.ids ?? [a.id]})],
  note_list: ['recall', a => ({limit: Math.min(a.limit ?? 20, 50), since: a.since, tag: a.type ? 'type:' + a.type : undefined})],
  note_update: ['remember', a => typed(a)],
  note_delete: ['remember', archive],
  note_supersede: ['remember', a => ({...drop(typed(a), 'supersedes_id', 'old_id'), id: a.id ?? a.supersedes_id ?? a.old_id})],
  session_recent: ['read', a => ({ids: ['session/' + a.session_id]})],
  session_expand: ['read', a => ({ids: ['session/' + a.session_id]})],
  session_search: ['recall', a => ({kind: 'session', query: a.query, limit: a.limit, since: a.since})],
  session_review: ['recall', a => ({kind: 'session', since: a.since, limit: a.limit})],
  agent_send: ['send', a => drop(opening(a, a.session_id ? undefined : a.topic, a.body ?? a.text ?? a.content), 'kind', 'topic')],
  agent_reply: ['send', a => ({...drop(a, 'close', 'reply_to_message_id', 'message_id', 'session_id'), re: a.reply_to_message_id ?? a.message_id, ...(a.reply_to_message_id ?? a.message_id ? {} : {thread: a.session_id})})],
  agent_session_create: ['send', a => opening(a, a.topic, a.message)],
  agent_inbox: ['inbox', a => ({limit: a.limit, all: a.status === 'delivered' || undefined})],
  agent_status: ['inbox', a => ({limit: a.limit ?? 10, all: true})],
  canon_create: ['remember', a => ({...drop(a, 'scope', 'agent', 'agent_name', 'mode', 'triggers', 'project_id'), kind: 'rule', meta: {for: a.scope === 'workspace' ? '*' : a.agent ?? a.agent_name}})],
  canon_update: ['remember', a => drop(a, 'mode', 'triggers')],
  canon_retire: ['remember', archive],
  canon_list: ['recall', a => ({kind: 'rule', limit: Math.min(a.limit ?? 50, 50)})],
  canon_get: ['read', a => ({ids: [a.id]})],
  canon_match: ['recall', a => ({kind: 'rule', query: a.text ?? a.prompt ?? a.query, limit: a.limit})],
  canon_propose: ['remember', a => ({...drop(a, 'agent', 'scope', 'mode', 'triggers', 'reason'), tags: ['proposal'], meta: {status: 'pending', to: a.agent ?? 'owner'}})],
  proposal_create: ['remember', a => ({...drop(opening(a, a.title, a.text), 'title', 'addressee', 'source_refs', 'request_key'), tags: ['proposal'], meta: {status: 'pending', to: a.addressee}})],
  proposal_list: ['recall', a => ({tag: 'proposal', limit: Math.min(a.limit ?? 20, 50)})],
  proposal_decide: ['remember', a => ({id: a.id, meta: {status: a.decision ?? a.status, ...(a.note ? {decision: a.note} : {})}})],
  qoopia_protocol: ['brief', () => ({})], qoopia_capabilities: ['brief', () => ({})], qoopia_guide: ['brief', () => ({})], tool_search: ['brief', () => ({})],
};
/** Aliases that are not memory: the session journal and the operator's agent management. Each checks, like the
 * verbs, that the connection may write and the caller may manage (a read-only token issues no keys). */
const SPECIAL: Record<string, (db: DB, who: Who, a: Args) => unknown> = {
  session_save: (db, who, a) => { mustWrite(who); return addTurns(db, who, {session: a.session_id ?? 'default', turns: [
    ...(a.user ? [{uid: (a.message_id ?? Date.now()) + ':u', role: 'user', text: a.user}] : []),
    ...(a.assistant ? [{uid: (a.message_id ?? Date.now()) + ':a', role: 'assistant', text: a.assistant}] : []),
    ...(a.content ? [{uid: a.message_id ?? String(Date.now()), role: a.role ?? 'user', text: a.content}] : [])]}); },
  agent_session_close: () => ({ok: true, note: 'threads have no status in Qoopia 6; nothing to close'}),
  agent_onboard: (db, who, a) => { mustManage(who); const r = addAgent(db, {name: a.name ?? a.agent_name, ws: who.agent.ws}); return {id: r.agent.id, name: r.agent.name, key: r.key}; },
  agent_list: (db, who) => ({agents: names(db, who.agent.ws)}),
  agent_deactivate: (db, who, a) => { mustManage(who); disable(db, mayManage(db, who.agent, agentOf(db, who, a.agent ?? a.name ?? a.id))); return {ok: true}; },
  agent_set_dreamer: (db, who, a) => {
    mustManage(who);
    if (who.agent.role !== 'owner') fail('FORBIDDEN', 'the nightly review reads every session; only the owner turns it on');
    db.run('UPDATE agent SET review = ? WHERE n = ?', [a.enabled === false ? 0 : 1, agentOf(db, who, a.agent ?? a.name).n]); return {ok: true};
  },
};
const agentOf = (db: DB, who: Who, ref: unknown) => find(db, who.agent.ws, String(ref ?? '')) ?? fail('NOT_FOUND', 'no such agent');
const FAMILIES: [string, string, string][] = [
  ['file_list file_get file_put', 'files', 'files left memory at the move to 6.0: they were written to the export-5/files folder beside memory.db, and the frozen 5.0 file keeps them'],
  ['skill_upsert skill_get skill_search skill_render_runbook skill_mark_tested skill_capture skill_draft_revise skill_compile skill_review skill_seal skill_session_open skill_session_get runtime_claim skill_run_authorize skill_observe skill_outcome skill_feedback skill_rate skill_loop operation_get', 'skills', 'skills are not part of Qoopia 6; their data stays in the frozen 5.0 file'],
  ['bridge_status bridge_catalogue bridge_refresh bridge_request bridge_material bridge_stage', 'bridges', 'bridges between installations are not part of Qoopia 6; write to another installation through its own connection'],
  ['work_handoff work_take work_release work_taken', 'work claims', 'work claims are gone: write a note with a key, e.g. remember({key: "work/<project>", text})'],
  ['extraction_preview extraction_run_get extraction_run_list extraction_review', 'extraction', 'Qoopia 6 calls no model: save what matters with remember'],
  ['export_plan export_bundle import_plan', 'export', 'export is an owner procedure now: qoopia export on the machine'],
  ['recall_trace_get recall_feedback', 'search diagnostics', 'recall answers with weak and degraded marks instead of traces'],
  ['connection_prepare agent_set_profile agent_set_shared_context memory_policy_list memory_policy_set memory_save_list memory_save_decide', 'management', 'agents, keys and connections are managed by the owner: qoopia agent … on the machine or the dashboard'],
  ['activity_list session_summarize note_relation_list connection_verify', 'other', 'removed in Qoopia 6; recall, read and the session journal cover what remains'],
];
export const REMOVED: Record<string, string> = Object.fromEntries(FAMILIES.flatMap(([n, , why]) => n.split(' ').map(x => [x, why])));

export type Ctx = {db: DB; who: Who; defer?: string[]};
/** Runs `name` (a verb or an old name) for `ctx.who`; logs one `call` row without any content. */
export async function call(ctx: Ctx, name: string, raw: unknown): Promise<unknown> {
  const t = performance.now(), {db, who} = ctx;
  let op = name, alias: string | null = null, fixed: string[] = [], ignored: string[] = [], out: unknown, err: string | null = null, k: number | null = null, ids: string | null = null;
  const argNames = raw && typeof raw === 'object' ? Object.keys(raw).sort().join(',') : '';
  try {
    if (REMOVED[name]) fail('REMOVED', `${name}: ${REMOVED[name]}`, {tool: 'brief', arguments: {}});
    if (SPECIAL[name]) { alias = name; op = name; out = await SPECIAL[name]!(db, who, (raw ?? {}) as Args); return out; }
    let args = raw;
    if (ALIASES[name]) {
      alias = name;
      const [verb, map] = ALIASES[name]!;
      op = verb; fixed.push(`${name}->${verb}`);
      args = Object.fromEntries(Object.entries(map((raw ?? {}) as Args)).filter(([, v]) => v !== undefined));
    }
    if (!VERBS.includes(op)) fail('NOT_FOUND', `no tool ${JSON.stringify(name)}; tools: ${VERBS.join(', ')}`, {tool: 'brief', arguments: {}});
    mustUseMemory(who);
    const n = normalize(op, args);
    fixed = [...fixed, ...n.fixed]; ignored = n.ignored;
    const a = n.args as Args;
    switch (op) {
      case 'recall': out = await recall(db, who, a); k = a.limit ?? 5; ids = ((out as {hits: {id: string}[]}).hits ?? []).map(h => h.id).join(','); break;
      case 'read': out = read(db, who, a as {ids: string[]}, ref => readSession(db, who, ref, a)); break;
      case 'remember': out = remember(db, who, a); break;
      case 'send': out = send(db, who, a); break;
      case 'inbox': out = inbox(db, who, a, list => (ctx.defer ? ctx.defer.push(...list) : markRead(db, who, list))); break;
      default: out = brief(db, who.agent);
    }
    if (typeof out === 'object' && out && (fixed.length || ignored.length)) out = {...out, ...(fixed.length ? {fixed} : {}), ...(ignored.length ? {ignored} : {})};
    return out;
  } catch (e) {
    err = e instanceof QError ? e.code : 'INTERNAL';
    throw e;
  } finally {
    db.run('INSERT INTO call(at, agent, key_id, via, auth, run, op, alias, args, fixed, ok, err, ms, chars_out, k, ids) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [Date.now(), who.agent.n, who.keyId, who.via, who.auth, who.run ?? null, op, alias, argNames, fixed.join(',') || null, err ? 0 : 1, err,
        Math.round(performance.now() - t), out === undefined ? 0 : JSON.stringify(out).length, k, ids]);
  }
}
/** The tail of an answer: unread mail, and `brief: due` when this identity had no start block for 24 hours. */
export function tails(db: DB, who: Who) {
  const unread = (db.query('SELECT count(*) AS c FROM mail WHERE rcpt = ? AND read_at IS NULL').get(who.agent.n) as {c: number}).c;
  const due = !who.agent.briefed || Date.now() - who.agent.briefed > 86400e3;
  return {...(unread ? {unread} : {}), ...(due ? {brief: 'due'} : {})};
}
