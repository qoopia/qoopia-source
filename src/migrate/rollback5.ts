/** rollback5: back to 5.0 with nothing lost. A copy of the frozen 5.0 file receives everything written in
 * 6.0 after the move — notes and rules, mail and its read marks, turns, new agents and keys, OAuth grants —
 * with their own ids, authors and times (plan §15: replaying through 5.0 tools would change ids and wake
 * agents again). The frozen file itself is never written; the result appears only after its checks pass. */
import {Database} from 'bun:sqlite';
import fs from 'node:fs';
import {openDb} from '../core/db.ts';
import {exportSince} from '../core/admin.ts';
import {hex, sha256} from '../core/hash.ts';

type Row = Record<string, any>;
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z') : null);
const scope = (s: string) => (s.includes('write') ? 'mcp:read mcp:write' : 'mcp:read');

export function rollback5(memory: string, frozen: string, dest: string) {
  const t0 = performance.now();
  if (fs.existsSync(dest)) throw new Error(`${dest} already exists`);
  const v6 = openDb(memory, {readonly: true});
  const seq = Number((v6.query("SELECT v FROM meta WHERE k = 'moved_seq'").get() as Row)?.v ?? NaN);
  if (!Number.isFinite(seq)) throw new Error('this memory file did not come from migrate5');
  const x = exportSince(v6, seq, 0), from = x.moved_from as {at: number; ws: Record<string, string>};
  const late = (v6.query('SELECT m.id, m.read_at FROM mail m WHERE m.n <= ? AND m.read_at > ?').all(seq, from.at) as Row[]);
  const tokens = v6.query('SELECT t.*, a.id AS agent_id, a.ws FROM oauth_token t JOIN agent a ON a.n = t.agent WHERE t.revoked IS NULL AND t.expires > ?').all(Date.now()) as Row[];
  const spent = (v6.query('SELECT hash FROM oauth_token WHERE revoked IS NOT NULL').all() as Row[]).map(r => r.hash);
  const clients = v6.query('SELECT * FROM oauth_client').all() as Row[];
  const turns = (x.turns as Row[]).filter(t => t.at > from.at);
  v6.close();
  fs.copyFileSync(frozen, dest + '.tmp');
  const old = new Database(dest + '.tmp');
  const counts = {agents: 0, notes: 0, rules: 0, mail: 0, read: 0, turns: 0, grants: 0};
  const broken = old.query('PRAGMA foreign_key_check').all().length;
  try {
    old.transaction(() => {
      const ws = (name: string) => from.ws[name] ?? from.ws.main!;
      const byN = new Map((x.agents as Row[]).map(a => [a.n as number, a]));
      const known = new Set((old.query('SELECT id FROM agents').all() as Row[]).map(r => r.id));
      for (const a of x.agents as Row[]) {
        if (a.name === 'qoopia' || String(a.id).startsWith('migration:')) continue;
        if (!known.has(a.id)) {
          old.run('INSERT INTO agents(id, workspace_id, name, type, api_key_hash, active, created_at) VALUES (?,?,?,?,?,?,?)',
            [a.id, ws(a.ws), a.name, a.role === 'owner' ? 'owner' : a.steward ? 'steward' : 'standard', a.key_hash ?? hex(sha256(crypto.randomUUID())), a.disabled ? 0 : 1, iso(a.created)]);
          counts.agents++;
        } else if (a.key_hash) old.run('UPDATE agents SET api_key_hash = ?, active = ? WHERE id = ?', [a.key_hash, a.disabled ? 0 : 1, a.id]);
      }
      const author = (n: number) => byN.get(n)!;
      const canon = new Set((old.query('SELECT id FROM canons').all() as Row[]).map(r => r.id));
      for (const n of x.notes as Row[]) {
        const a = author(n.author), tags = JSON.parse(n.tags) as string[], meta = JSON.parse(n.meta);
        if (n.kind === 'rule') {
          const forAll = meta.for === '*', target = forAll ? null : (x.agents as Row[]).find(r => r.name === meta.for && r.ws === a.ws)?.id ?? a.id;
          if (canon.has(n.id)) old.run("UPDATE canons SET text = ?, status = ?, updated_at = ? WHERE id = ?", [n.body.slice(0, 2000), meta.status === 'archived' ? 'retired' : 'active', iso(n.at), n.id]);
          else old.run("INSERT INTO canons(id, workspace_id, scope, agent_id, text, mode, status, source, created_by, created_at, updated_at) VALUES (?,?,?,?,?,'always',?,'manual',?,?,?)",
            [n.id, ws(a.ws), forAll ? 'workspace' : 'agent', target, n.body.slice(0, 2000), meta.status === 'archived' ? 'retired' : 'active', a.id, iso(n.created), iso(n.at)]);
          counts.rules++;
          continue;
        }
        const type = tags.find(t => t.startsWith('type:'))?.slice(5) ?? (n.kind === 'checkpoint' ? 'context' : 'note');
        const keep = JSON.stringify(tags.filter(t => !t.startsWith('type:')));
        const exists = old.query('SELECT 1 FROM notes WHERE id = ?').get(n.id);
        if (exists) old.run('UPDATE notes SET text = ?, tags = ?, metadata = ?, visibility = ?, subject_key = coalesce(?, subject_key), updated_at = ?, updated_at_ms = ?, deleted_at = NULL WHERE id = ?',
          [n.body, keep, n.meta, n.private ? 'private' : 'workspace', n.key, iso(n.at), n.at, n.id]);
        else old.run(`INSERT INTO notes(id, workspace_id, agent_id, type, text, metadata, tags, visibility, subject_key, source, created_at, updated_at, updated_at_ms, created_at_ms)
          VALUES (?,?,?,?,?,?,?,?,?,'mcp',?,?,?,?)`, [n.id, ws(a.ws), a.id, type, n.body, n.meta, keep, n.private ? 'private' : 'workspace', n.key, iso(n.created), iso(n.at), n.at, n.created]);
        counts.notes++;
      }
      for (const m of x.mail as Row[]) {
        const s = author(m.sender), w = ws(s.ws);
        if (!old.query('SELECT 1 FROM agent_comm_sessions WHERE id = ?').get(m.thread))
          old.run('INSERT INTO agent_comm_sessions(id, workspace_id, topic, created_by_agent_id, created_at, updated_at) VALUES (?,?,?,?,?,?)',
            [m.thread, w, m.body.split('\n', 1)[0].slice(0, 500) || 'mail', m.sender_id, iso(m.at), iso(m.at)]);
        old.run('INSERT OR IGNORE INTO agent_comm_messages(id, workspace_id, session_id, sender_agent_id, recipient_agent_id, kind, body, delivered_at, parent_message_id, created_at, idempotency_key) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          [m.id, w, m.thread, m.sender_id, m.rcpt_id, m.re ? 'reply' : 'request', m.body, iso(m.read_at), m.re, iso(m.at), m.key]);
        counts.mail++;
      }
      for (const m of late) counts.read += old.run('UPDATE agent_comm_messages SET delivered_at = coalesce(delivered_at, ?) WHERE id = ?', [iso(m.read_at), m.id]).changes;
      for (const t of turns) {
        const a = (x.agents as Row[]).find(r => r.n === t.agent)!;
        if (!old.query('SELECT 1 FROM sessions WHERE id = ?').get(t.session))
          old.run('INSERT INTO sessions(id, workspace_id, agent_id, metadata, created_at, last_active) VALUES (?,?,?,?,?,?)',
            [t.session, ws(a.ws), t.agent_id, JSON.stringify(t.project ? {continuity_project: t.project} : {}), iso(t.at), iso(t.at)]);
        counts.turns += old.run('INSERT OR IGNORE INTO session_messages(workspace_id, session_id, agent_id, role, content, created_at, ingest_uuid) VALUES (?,?,?,?,?,?,?)',
          [ws(a.ws), t.session, t.agent_id, t.role, t.body, iso(t.at), t.uid]).changes;
      }
      for (const c of clients) old.run("INSERT OR IGNORE INTO oauth_clients(id, name, client_secret_hash, redirect_uris, created_at) VALUES (?,?,?,?,?)",
        [c.id, c.name, hex(sha256(crypto.randomUUID())), c.redirect_uris, iso(c.created)]);
      for (const t of tokens) counts.grants += old.run(`INSERT OR IGNORE INTO oauth_tokens(token_hash, client_id, agent_id, workspace_id, token_type, code_challenge, code_challenge_method,
        redirect_uri, expires_at, revoked, granted_scope) VALUES (?,?,?,?,?,?,?,?,?,0,?)`, [t.hash, t.client, t.agent_id, ws(t.ws), t.kind, t.challenge, t.challenge ? 'S256' : null,
        t.redirect_uri, iso(t.expires), scope(t.scope)]).changes;
      for (const h of spent) old.run('UPDATE oauth_tokens SET revoked = 1 WHERE token_hash = ?', [h]);
    })();
    const check = (old.query('PRAGMA integrity_check').get() as Row).integrity_check;
    const fk = old.query('PRAGMA foreign_key_check').all().length;
    if (check !== 'ok' || fk > broken) throw new Error(`the 5.0 file after rollback fails its checks: ${check}, ${fk - broken} new broken references`);
  } catch (e) {
    old.close();
    fs.rmSync(dest + '.tmp', {force: true});
    throw e;
  }
  old.close();
  fs.renameSync(dest + '.tmp', dest);
  return {...counts, seconds: Math.round((performance.now() - t0) / 100) / 10};
}
