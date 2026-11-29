/** A synthetic 5.0.x memory file built from the real 5.0.25 / 5.0.26 schema (tests/fixtures/schema-*.sql)
 * with a row in every class migrate5 handles, departing subsystems included. No real data. */
import {Database} from 'bun:sqlite';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const KEYS = {owner: 'q_owner-key-aaaaaaaaaaaaaaaaaaaaaaaaaaaa', tim: 'q_tim-key-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', liam: 'q_liam-key-ccccccccccccccccccccccccccc'};
const h = (s: string) => createHash('sha256').update(s).digest('hex');
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400e3).toISOString().slice(0, 19) + 'Z';

export function fixture5(file: string, schema: 56 | 57, o: {empty?: boolean; bulk?: number} = {}) {
  fs.rmSync(file, {force: true});
  const db = new Database(file, {create: true});
  db.run(fs.readFileSync(path.join(import.meta.dir, `../fixtures/schema-${schema}.sql`), 'utf8'));
  const ins = (t: string, row: Record<string, unknown>) =>
    db.run(`INSERT INTO ${t}(${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`, Object.values(row) as never[]);
  for (let v = 1; v <= schema; v++) ins('schema_versions', {version: v, description: 'v' + v, applied_at: iso(400)});
  if (o.empty) { db.close(); return; }
  ins('workspaces', {id: 'W1', name: 'Main', slug: 'default'});
  ins('workspaces', {id: 'W2', name: 'XY', slug: 'xy-ai'});
  ins('workspaces', {id: 'W3', name: 'Canary', slug: 'canary-abc'});
  const agent = (id: string, ws: string, name: string, type = 'standard', active = 1, key = 'k-' + id, meta = '{}') =>
    ins('agents', {id, workspace_id: ws, name, type, api_key_hash: h(key), active, metadata: meta, created_at: iso(300)});
  agent('A_OWN', 'W1', 'Askhat', 'owner', 1, KEYS.owner);
  agent('A_LIAM', 'W1', 'Liam', 'steward', 1, KEYS.liam);
  agent('A_TIM', 'W1', 'Tim', 'standard', 1, KEYS.tim);
  agent('A_KIRI', 'W1', 'KIRI', 'standard', 1, 'kiri', '{"dreamer":true}');
  agent('A_OLD', 'W1', 'Leo', 'standard', 0);
  agent('A_TEST', 'W1', 'agentcomm-smoke-x1', 'standard', 0);
  agent('A_GPT', 'W1', 'GPT', 'claude-privileged', 1);
  agent('A_XY', 'W2', 'XY', 'standard', 1);
  agent('A_CAN', 'W3', 'canary-owner', 'owner', 0);
  const note = (id: string, r: Record<string, unknown>) => ins('notes', {id, workspace_id: 'W1', agent_id: 'A_TIM', type: 'knowledge', text: 'note ' + id,
    created_at: iso(10), updated_at: iso(10), updated_at_ms: Date.now() - 10 * 86400e3, ...r});
  note('N_OLD1', {text: 'Backup runs at 04:00', subject_key: 'state/backup', valid_until: iso(5), created_at: iso(20)});
  note('N1', {text: 'Backup runs at 05:15\nmoved after the cloud copy', subject_key: 'state/backup', supersedes_id: 'N_OLD1', tags: '["infra","backup"]'});
  note('N3', {text: 'Relay port 8647', created_at: iso(15)});
  note('N4', {text: 'Relay port retired, wake by subscription'});
  ins('note_relations', {id: 'R1', workspace_id: 'W1', source_note_id: 'N4', target_note_id: 'N3', relation_type: 'supersedes', created_by_agent_id: 'A_TIM'});
  note('N5', {text: 'deleted thing', deleted_at: iso(2)});
  note('N6', {agent_id: null, text: 'Imported in July without an author', source: 'migration'});
  note('N7', {text: 'Tim private: test account notes', visibility: 'private'});
  note('N8', {text: 'Handoff: release in progress', tags: '["handoff"]', type: 'context'});
  note('N9', {text: 'Pricing v1', subject_key: 'decisions/pricing', created_at: iso(30), updated_at: iso(30), updated_at_ms: Date.now() - 30 * 86400e3});
  note('N9B', {text: 'Pricing v2', subject_key: 'decisions/pricing'});
  note('N10', {text: 'Answer the owner in Russian', type: 'rule'});
  note('N11', {text: 'the deploy token is ghp_abcdefghijklmnopqrstuvwxyz0123456789 keep it'});
  note('N12', {text: 'Old closed note without successor', valid_until: iso(3)});
  note('N_XY', {workspace_id: 'W2', agent_id: 'A_XY', text: 'XY family note'});
  note('N_CAN', {workspace_id: 'W3', agent_id: 'A_CAN', text: 'canary note'});
  note('N_LEO', {agent_id: 'A_OLD', text: 'Leo wrote this before retiring'});
  for (let i = 0; i < (o.bulk ?? 0); i++) note('NB' + i, {text: `bulk note ${i} `.repeat(40)});
  ins('sessions', {id: 'S1', workspace_id: 'W1', agent_id: 'A_TIM', metadata: '{"continuity_project":"/work/qoopia"}', created_at: iso(3), last_active: iso(1)});
  ins('sessions', {id: 'S2', workspace_id: 'W1', agent_id: 'A_TIM', metadata: '{"continuity_project":"/work/qoopia"}', created_at: iso(2), last_active: iso(1)});
  const cont = (id: string, session: string, days: number, extra: Record<string, unknown> = {}) =>
    note(id, {type: 'context', source: 'qoopia-continuity', session_id: session, text: 'State of ' + id, updated_at: iso(days), updated_at_ms: Date.now() - days * 86400e3, ...extra});
  cont('C_S1_OLD', 'S1', 3, {invalidated_at: iso(2), invalidated_at_ms: Date.now() - 2 * 86400e3});
  cont('C_S1', 'S1', 2, {supersedes_id: 'C_S1_OLD'});
  cont('C_S2', 'S2', 1);
  ins('canons', {id: 'K1', workspace_id: 'W1', scope: 'agent', agent_id: 'A_TIM', text: 'Answer the owner in Russian', mode: 'always', status: 'active', source: 'rule_import',
    source_note_id: 'N10', created_by: 'A_TIM', created_at: iso(40), updated_at: iso(40), applied_count: 3});
  ins('canons', {id: 'K2', workspace_id: 'W1', scope: 'workspace', text: 'Never print secrets', mode: 'always', status: 'active', created_by: 'A_LIAM', created_at: iso(40), updated_at: iso(40), applied_count: 5});
  ins('canons', {id: 'K3', workspace_id: 'W1', scope: 'agent', agent_id: 'A_TIM', text: 'Unused rule', mode: 'contextual', triggers: '{"words":["x"]}', status: 'active', created_by: 'A_TIM', created_at: iso(40), updated_at: iso(40), applied_count: 0});
  ins('canons', {id: 'K0', workspace_id: 'W1', scope: 'agent', agent_id: 'A_TIM', text: 'Answer in Russian', mode: 'always', status: 'superseded', superseded_by: 'K1', created_by: 'A_TIM', created_at: iso(60), updated_at: iso(40)});
  if (schema === 57) ins('proposals', {id: 'P1', workspace_id: 'W1', proposed_by: 'A_KIRI', addressee: 'Askhat', title: 'Shorter rules', text: 'Merge two rules', request_key: 'r1', created_at: iso(1), updated_at: iso(1)});
  ins('agent_comm_sessions', {id: 'T1', workspace_id: 'W1', topic: 'release', created_by_agent_id: 'A_TIM'});
  const mail = (id: string, from: string, to: string, kind: string, extra: Record<string, unknown> = {}) =>
    ins('agent_comm_messages', {id, workspace_id: 'W1', session_id: 'T1', sender_agent_id: from, recipient_agent_id: to, kind, body: 'mail ' + id, created_at: iso(1), ...extra});
  mail('M1', 'A_TIM', 'A_LIAM', 'request', {idempotency_key: 'tim-1'});
  mail('M2', 'A_LIAM', 'A_TIM', 'reply', {parent_message_id: 'M1', delivered_at: iso(0.5)});
  mail('M3', 'A_TIM', 'A_LIAM', 'ack', {parent_message_id: 'M2'});
  mail('M4', 'A_TEST', 'A_TIM', 'request');
  const msg = (role: string, content: string, days: number, uuid?: string) =>
    ins('session_messages', {workspace_id: 'W1', session_id: 'S1', agent_id: 'A_TIM', role, content, created_at: iso(days), ingest_uuid: uuid ?? null});
  msg('user', 'Please move the backup', 1, 'u-1');
  msg('assistant', 'Moved it to 05:15', 1, 'u-2');
  msg('tool', '{"stdout":"…"}', 1);
  msg('assistant', 'Action requested: run tests', 1);
  msg('user', 'An old question', 45);
  msg('user', 'data:image/png;base64,' + 'A'.repeat(2000), 1);
  ins('oauth_clients', {id: 'OC1', name: 'ChatGPT', client_secret_hash: h('s'), redirect_uris: '["https://chatgpt.com/cb"]', created_at: iso(30)});
  ins('oauth_clients', {id: 'OC2', name: 'Old', client_secret_hash: h('s2'), redirect_uris: '[]', created_at: iso(90)});
  ins('oauth_tokens', {token_hash: h('refresh-live'), client_id: 'OC1', agent_id: 'A_GPT', workspace_id: 'W1', token_type: 'refresh', expires_at: iso(-30), granted_scope: 'mcp:read mcp:write mcp:admin'});
  ins('oauth_tokens', {token_hash: h('refresh-dead'), client_id: 'OC2', agent_id: 'A_GPT', workspace_id: 'W1', token_type: 'refresh', expires_at: iso(-30), revoked: 1});
  ins('files', {id: 'F1', workspace_id: 'W1', owner_agent_id: 'A_OWN', filename: 'plan.txt', mime: 'text/plain', size: 5, sha256: h('hello'), content: new TextEncoder().encode('hello'), uploaded_by_agent_id: 'A_OWN'});
  const departing: [string, Record<string, unknown>][] = [['skill_drafts', {}], ['entity_pages', {type: 'knowledge', workspace_id: 'W1'}], ['bridges', {state: 'active', workspace_id: 'W1'}]];
  for (const [t, given] of departing) ins(t, {id: t + '-1', ...filler(db, t), ...given});
  db.close();
}
/** Fills the remaining NOT NULL columns of a departing table with placeholders, whatever its shape. */
function filler(db: Database, table: string) {
  const out: Record<string, unknown> = {};
  for (const c of db.query(`PRAGMA table_info(${table})`).all() as {name: string; type: string; notnull: number; dflt_value: unknown}[])
    if (c.notnull && c.dflt_value === null && c.name !== 'id') out[c.name] = /INT|REAL/i.test(c.type) ? 1 : 'x';
  return out;
}
