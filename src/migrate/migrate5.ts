/** migrate5: a 5.0.25 / 5.0.26 memory file (schema 56 or 57) → a new 6.0.0 memory.db beside it.
 * The old file is opened read-only and never changed; its SHA-256 is checked before and after.
 * The data map is plan §15; acceptance runs on every run and a red acceptance leaves no memory.db. */
import {Database} from 'bun:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {openDb, metaSet, nextSeq, type DB} from '../core/db.ts';
import {hex, mailHash, metaJson, sha256, tagsJson, versionHash} from '../core/hash.ts';
import {redact} from '../core/secrets.ts';
import {fsck} from '../core/admin.ts';

type Row = Record<string, any>;
const DAY = 86400e3;
const ms = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v ? Date.parse(v.endsWith('Z') || v.includes('+') ? v : v + 'Z') : 0) || 0;
const json = (s: unknown, d: any) => { try { return typeof s === 'string' ? JSON.parse(s) : d; } catch { return d; } };
const TEST = /(^|[-_ ])(test|smoke|canary|probe|boundary|dashcheck|dashfix|live-check)/i;
export async function fileHash(file: string) {
  const h = new Bun.CryptoHasher('sha256');
  for await (const chunk of Bun.file(file).stream()) h.update(chunk);
  return h.digest('hex');
}

export type Report = {source: string; schema: number; source_sha256: string; counts: Record<string, [number, number]>;
  redacted: number; refused_turns: number; unresolved: string[]; mismatches: string[]; fsck: unknown; digest: string; rerun_digest?: string;
  control: {queries: number; differ: string[]}; files: number; ok: boolean; seconds: number};

/** Builds the 6.0.0 file from `src`. `dest` appears only after acceptance is green. */
/** `maxPages` caps the new file (SQLITE_FULL), the drill for a full disk. */
export async function migrate5(src: string, dest: string, o: {now?: number; exportDir?: string; rerun?: boolean; maxPages?: number} = {}): Promise<Report> {
  const t0 = performance.now(), now = o.now ?? Date.now();
  if (fs.existsSync(dest)) throw new Error(`${dest} already exists: migrate5 never overwrites a memory file`);
  const before = await fileHash(src);
  const old = new Database(src, {readonly: true});
  const schema = (old.query('SELECT max(version) AS v FROM schema_versions').get() as {v: number}).v;
  if (schema !== 56 && schema !== 57) throw new Error(`schema ${schema}: migrate5 moves 5.0.25 (56) and 5.0.26 (57); update 5.0.x to 5.0.25 first`);
  const tmp = dest + '.tmp';
  for (const f of [tmp, tmp + '-wal', tmp + '-shm']) fs.rmSync(f, {force: true});
  const db = openDb(tmp, {create: true});
  if (o.maxPages) db.run(`PRAGMA max_page_count = ${Math.floor(o.maxPages)}`);
  let report: Report;
  try {
    const m = build(old, db, now, schema);
    const files = o.exportDir ? exportFiles(old, o.exportDir, m) : 0;
    report = accept(old, db, m, src, schema, before, files, t0);
    if (o.rerun !== false) {
      const again = openDb(':memory:', {create: true});
      build(old, again, now, schema, true);
      report.rerun_digest = digest(again);
      again.close();
      if (report.rerun_digest !== report.digest) report.mismatches.push('a second run gave other fingerprints');
    }
  } catch (e) {
    db.close(); old.close();
    for (const f of [tmp, tmp + '-wal', tmp + '-shm']) fs.rmSync(f, {force: true});
    throw e;
  }
  old.close();
  const after = await fileHash(src);
  if (after !== before) report.mismatches.push('the 5.0 file changed during the move');
  report.ok = !report.unresolved.length && !report.mismatches.length && (report.fsck as {ok: boolean}).ok && !report.control.differ.length;
  report.seconds = Math.round((performance.now() - t0) / 100) / 10;
  if (!report.ok) {
    db.close();
    for (const f of [tmp, tmp + '-wal', tmp + '-shm']) fs.rmSync(f, {force: true});
    return report;
  }
  // A plain rollback-journal file at rest: any tool opens it read-only; the server turns WAL back on.
  db.run('PRAGMA journal_mode = DELETE');
  db.close();
  fs.renameSync(tmp, dest);
  for (const f of [tmp + '-wal', tmp + '-shm']) fs.rmSync(f, {force: true});
  return report;
}

type Map5 = {agents: Map<string, number>; agentIds: Map<number, string>; ws: Map<string, string>; gone: Record<string, string>;
  expect: Map<string, string>; counts: Record<string, [number, number]>; redacted: number; refused: number; notes: Set<string>};

function build(old: Database, db: DB, now: number, schema: number, quiet = false): Map5 {
  const all = (sql: string, ...p: unknown[]) => old.query(sql).all(...(p as [])) as Row[];
  const m: Map5 = {agents: new Map(), agentIds: new Map(), ws: new Map(), gone: {}, expect: new Map(), counts: {}, redacted: 0, refused: 0, notes: new Set()};
  const count = (k: string, s: number, t: number) => { const c = m.counts[k] ??= [0, 0]; c[0] += s; c[1] += t; };
  const clean = (text: string) => { const r = redact(text); if (r.cut.length) m.redacted++; return r.text; };
  db.transaction(() => {
    // Spaces: the main workspace is `main`, the others keep their slug; a canary space does not move.
    const spaces = all('SELECT w.id, w.slug, (SELECT count(*) FROM notes n WHERE n.workspace_id = w.id) AS notes FROM workspaces w ORDER BY notes DESC, w.id');
    spaces.forEach((w, i) => { if (!TEST.test(w.slug)) m.ws.set(w.id, i === 0 ? 'main' : w.slug); });
    // Agents that are active or wrote something that moves; test agents never.
    const used = new Set(all(`SELECT agent_id AS a FROM notes WHERE agent_id IS NOT NULL UNION SELECT sender_agent_id FROM agent_comm_messages
      UNION SELECT recipient_agent_id FROM agent_comm_messages UNION SELECT created_by FROM canons WHERE created_by IS NOT NULL
      UNION SELECT agent_id FROM canons WHERE agent_id IS NOT NULL ${schema === 57 ? 'UNION SELECT proposed_by FROM proposals' : ''}
      UNION SELECT agent_id FROM sessions WHERE agent_id IS NOT NULL`).map(r => r.a));
    const putAgent = db.query('INSERT INTO agent(id, name, ws, role, steward, review, key_hash, created, seen, disabled) VALUES (?,?,?,?,?,?,?,?,?,?)');
    for (const a of all('SELECT * FROM agents ORDER BY created_at, id')) {
      const ws = m.ws.get(a.workspace_id);
      if (!ws || TEST.test(a.name) || (!a.active && !used.has(a.id))) { m.gone[a.id] = 'test or unused agent'; continue; }
      const meta = json(a.metadata, {});
      const role = a.type === 'owner' || a.authority_profile === 'owner' ? 'owner' : a.type === 'ingest-daemon' ? 'runtime' : 'agent';
      const n = Number(putAgent.run(a.id, a.name, ws, role, a.type === 'steward' ? 1 : 0, meta.dreamer ? 1 : 0, a.active ? a.api_key_hash : null,
        ms(a.created_at), ms(a.last_seen) || null, a.active ? null : ms(a.created_at) || now).lastInsertRowid);
      m.agents.set(a.id, n); m.agentIds.set(n, a.id);
    }
    // Notes without an author belong to one disabled `migration` agent per space.
    const system = (ws: string) => {
      const id = 'migration:' + ws;
      if (!m.agents.has(id)) m.agents.set(id, Number(putAgent.run(id, 'migration', ws, 'agent', 0, 0, null, 0, null, 0).lastInsertRowid));
      return m.agents.get(id)!;
    };
    const author = (agentId: string | null, wsId: string) => (agentId && m.agents.get(agentId)) || system(m.ws.get(wsId)!);

    // Supersede chains from both sources: old → new.
    const next = new Map<string, string>();
    for (const r of all("SELECT id AS new, supersedes_id AS old FROM notes WHERE supersedes_id IS NOT NULL UNION SELECT source_note_id, target_note_id FROM note_relations WHERE relation_type = 'supersedes'")) next.set(r.old, r.new);
    const notes = all('SELECT * FROM notes ORDER BY coalesce(created_at_ms, 0), created_at, id');
    const byId = new Map(notes.map(r => [r.id as string, r]));
    const head = (id: string) => { const seen = new Set<string>(); let cur = id; while (next.has(cur) && !seen.has(cur)) { seen.add(cur); cur = next.get(cur)!; } return cur; };
    const imported = new Set(all('SELECT source_note_id AS s FROM canons WHERE source_note_id IS NOT NULL').map(r => r.s));
    // Session states written by the 5.0 summariser cannot be rebuilt (6.0 calls no model), so every current
    // one moves as a checkpoint; the newest of each agent × project carries the key cp/<project>.
    const cpRows = all(`SELECT n.*, json_extract(s.metadata, '$.continuity_project') AS project FROM notes n LEFT JOIN sessions s ON s.id = n.session_id
      WHERE n.source = 'qoopia-continuity' AND n.deleted_at IS NULL AND n.invalidated_at IS NULL ORDER BY n.updated_at_ms, n.id`)
      .filter(r => m.ws.has(r.workspace_id) && r.agent_id && m.agents.has(r.agent_id));
    const cps = new Map<string, Row>();
    for (const r of cpRows) cps.set(r.agent_id + '\u0000' + (r.project || 'default'), r);
    const newest = new Set([...cps.values()].map(r => r.id));
    const putNote = db.query('INSERT INTO note(id, author, editor, key, kind, body, tags, meta, private, hash, vh, seq, at, created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const putOld = db.query('INSERT INTO note_old(n, seq, old_id, kind, body, tags, meta, hash, vh, editor, at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    const nOf = new Map<string, number>();
    const insert = (id: string, a: number, key: string | null, kind: string, body: string, tags: string[], meta: Record<string, unknown>, priv: number, at: number, created: number) => {
      body = clean(body);
      const v = {kind, key, tags: tagsJson(tags), meta: metaJson(meta), private: priv, hash: sha256(body)};
      const vh = versionHash(v);
      const n = Number(putNote.run(id, a, a, key, kind, body, v.tags, v.meta, priv, v.hash, vh, nextSeq(db), at, created).lastInsertRowid);
      nOf.set(id, n); m.notes.add(id); m.expect.set(id, hex(sha256(body)) + ':' + a);
      return n;
    };
    const oldVersion = (n: number, r: Row, kind = 'note') => {
      const body = clean(r.text), tags = tagsJson(r.tags ? json(r.tags, []) : []), meta = metaJson(json(r.metadata, {}));
      const vh = versionHash({kind, key: null, tags, meta, private: 0, hash: sha256(body)});
      putOld.run(n, nextSeq(db), r.id, kind, body, tags, meta, sha256(body), vh, author(r.agent_id, r.workspace_id), ms(r.updated_at_ms || r.updated_at));
    };
    // Keys: the newest live note of an author takes it; earlier ones keep it as a tag.
    const keyed = new Map<string, string>();
    const live = notes.filter(r => {
      if (!m.ws.has(r.workspace_id) || (r.agent_id && !m.agents.has(r.agent_id) && m.gone[r.agent_id])) { m.gone[r.id] = 'test space or test agent'; return false; }
      if (r.deleted_at) { m.gone[r.id] = 'deleted in 5.0'; return false; }
      if (r.source === 'qoopia-continuity') return false;
      if (imported.has(r.id)) return false;
      return !(next.has(r.id) && head(r.id) !== r.id);
    });
    count('notes', live.length + cpRows.length, 0);
    for (const r of live) if (r.subject_key) keyed.set(author(r.agent_id, r.workspace_id) + '\u0000' + r.subject_key, r.id);
    for (const r of live) {
      const a = author(r.agent_id, r.workspace_id), tags: string[] = [...json(r.tags, []), 'type:' + r.type];
      let key: string | null = null;
      if (r.subject_key) { if (keyed.get(a + '\u0000' + r.subject_key) === r.id) key = r.subject_key; else tags.push('key:' + r.subject_key); }
      if (schema === 56 && tags.includes('dreaming.proposal')) tags.push('proposal');
      const meta = json(r.metadata, {});
      if (r.valid_until || r.invalidated_at) meta.status = 'archived';
      insert(r.id, a, key, tags.includes('handoff') ? 'checkpoint' : 'note', r.text, tags, meta, r.visibility === 'private' ? 1 : 0,
        ms(r.updated_at_ms || r.updated_at), ms(r.created_at_ms || r.created_at));
      count('notes', 0, 1);
    }
    for (const r of cpRows) {
      const project = r.project || 'default', key = newest.has(r.id) ? 'cp/' + (project.length > 190 ? hex(sha256(project)).slice(0, 16) : project) : null;
      insert(r.id, m.agents.get(r.agent_id)!, key, 'checkpoint', r.text, ['type:context'], {project, session: r.session_id}, 0, ms(r.updated_at_ms || r.updated_at), ms(r.created_at));
      count('notes', 0, 1);
    }
    // Earlier versions: every closed note of a chain whose head moved resolves to that head.
    for (const r of notes) {
      if (r.deleted_at || r.source === 'qoopia-continuity' || m.notes.has(r.id) || imported.has(r.id) || !m.ws.has(r.workspace_id)) continue;
      const n = nOf.get(head(r.id));
      if (n) oldVersion(n, r); else m.gone[r.id] ??= 'replaced by a deleted note';
    }
    // An earlier revision of a session state resolves to the current one, without its old text.
    for (const r of notes) if (r.source === 'qoopia-continuity' && !m.notes.has(r.id)) {
      const h = head(r.id);
      m.gone[r.id] = !r.deleted_at && m.notes.has(h) ? '→' + h : r.deleted_at ? 'deleted in 5.0' : 'earlier automatic session note';
    }

    // Rules: canons become notes of kind rule; never applied (older than 14 days) and over budget become plain notes.
    const canons = all('SELECT * FROM canons ORDER BY applied_count DESC, created_at, id');
    const target = (c: Row) => (c.scope === 'agent' ? (m.agents.has(c.agent_id) ? c.agent_id : null) : '*');
    const used2 = new Map<string, number>();
    let general = 0;
    for (const c of canons.filter(c => c.status === 'active')) {
      const t = target(c);
      if (t === null || !m.ws.has(c.workspace_id)) { m.gone[c.id] = 'rule of a test agent'; continue; }
      count('rules', 1, 0);
      const name = t === '*' ? '*' : (old.query('SELECT name FROM agents WHERE id = ?').get(t) as Row).name;
      const writer = author(c.created_by ?? (t === '*' ? null : t), c.workspace_id);
      const meta: Record<string, unknown> = {for: name, applied: c.applied_count, ...(c.mode === 'contextual' && c.triggers !== '{}' ? {triggers: json(c.triggers, {})} : {})};
      let kind = 'rule', tags = ['type:rule'];
      const len = String(c.text).length, mine = used2.get(t) ?? 0;
      if (!c.applied_count && ms(c.created_at) < now - 14 * DAY) { kind = 'note'; tags = ['rule:retired']; }
      else if (t === '*' ? general + len > 1200 : mine + general + len > 4000) { kind = 'note'; tags = ['rule:overflow']; }
      else if (t === '*') general += len; else used2.set(t, mine + len);
      const n = insert(c.id, writer, null, kind, c.text, tags, meta, 0, ms(c.updated_at), ms(c.created_at));
      if (c.source_note_id && byId.has(c.source_note_id)) oldVersion(n, byId.get(c.source_note_id)!, 'rule');
      count('rules', 0, 1);
    }
    for (const c of canons.filter(c => c.status !== 'active')) {
      let h = c.superseded_by, guard = 0;
      while (h && guard++ < 50) { const nx = canons.find(x => x.id === h); if (!nx || nx.status === 'active') break; h = nx.superseded_by; }
      const n = h && nOf.get(h);
      if (n) oldVersion(n, {...c, workspace_id: c.workspace_id, agent_id: c.created_by, metadata: '{}', tags: '[]'}, 'rule'); else m.gone[c.id] = 'retired rule';
    }
    for (const id of imported) if (!nOf.has(id) && !m.gone[id] && !(db.query('SELECT 1 FROM note_old WHERE old_id = ?').get(id))) m.gone[id] = 'imported into a retired rule';
    // Proposals (5.0.26): notes tagged proposal, by their author.
    if (schema === 57) for (const p of all('SELECT * FROM proposals ORDER BY created_at, id')) {
      if (!m.ws.has(p.workspace_id) || !m.agents.has(p.proposed_by)) { m.gone[p.id] = 'proposal of a test agent'; continue; }
      count('proposals', 1, 0);
      insert(p.id, m.agents.get(p.proposed_by)!, null, 'note', p.title + '\n\n' + p.text, ['proposal'],
        {status: p.status, to: p.addressee, ...(p.decision_note ? {decision: p.decision_note} : {}), ...(p.source_refs !== '[]' ? {refs: json(p.source_refs, [])} : {})}, 0, ms(p.updated_at), ms(p.created_at));
      count('proposals', 0, 1);
    }

    // Mail: one letter per recipient; acks and test agents stay behind; the thread is the 5.0 session id.
    // Letters 5.0 never delivered stay unread in the inbox, but are not pushed again as wakes or bounced: they are old.
    const putMail = db.query('INSERT INTO mail(n, id, thread, re, sender, rcpt, body, key, dedupe, at, read_at, wake_tries, bounced) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const r of all('SELECT * FROM agent_comm_messages ORDER BY created_at, id')) {
      const s = m.agents.get(r.sender_agent_id), t = m.agents.get(r.recipient_agent_id);
      if (r.kind === 'ack' || !s || !t) { m.gone[r.id] = r.kind === 'ack' ? 'delivery receipt' : 'mail of a test agent'; continue; }
      count('mail', 1, 0);
      const body = clean(r.body), thread = r.session_id;
      putMail.run(nextSeq(db), r.id, thread, r.parent_message_id, s, t, body, r.idempotency_key, mailHash(r.sender_agent_id, r.recipient_agent_id, thread === r.id ? '' : thread, body),
        ms(r.created_at), r.delivered_at ? ms(r.delivered_at) : null, r.delivered_at ? 0 : 5, r.delivered_at ? null : now);
      m.expect.set(r.id, hex(sha256(body)) + ':' + s);
      count('mail', 0, 1);
    }
    // Turns of the last 30 days: what the human and the agent said, not tool calls.
    const putTurn = db.query('INSERT OR IGNORE INTO turn(agent, session, uid, project, role, body, hash, at) VALUES (?,?,?,?,?,?,?,?)');
    for (const r of all(`SELECT m.id, m.session_id, m.role, m.content, m.created_at, m.metadata, m.ingest_uuid, coalesce(m.agent_id, s.agent_id) AS agent,
      json_extract(s.metadata, '$.continuity_project') AS project FROM session_messages m JOIN sessions s ON s.id = m.session_id
      WHERE m.created_at >= ? AND m.role IN ('user', 'assistant') AND m.content NOT LIKE 'Action request%' ORDER BY m.id`, new Date(now - 30 * DAY).toISOString().slice(0, 19))) {
      const a = m.agents.get(r.agent);
      if (!a) continue;
      count('turns', 1, 0);
      if (r.content.length > 32000 || /data:[\w.+-]+\/[\w.+-]+;base64,|[A-Za-z0-9+/=]{1000,}/.test(r.content)) { m.refused++; continue; }
      const body = clean(r.content), at = ms(json(r.metadata, {}).native_timestamp) || ms(r.created_at);
      if (putTurn.run(a, r.session_id, r.ingest_uuid ?? 'm' + r.id, r.project, r.role, body, sha256(body), at).changes) count('turns', 0, 1); else m.refused++;
    }
    // Live OAuth grants only, by their hashes; mcp:admin becomes plain read and write.
    const grants = all(`SELECT * FROM oauth_tokens WHERE revoked = 0 AND token_type IN ('access', 'refresh') AND expires_at > ?`, new Date(now).toISOString());
    for (const c of all('SELECT * FROM oauth_clients ORDER BY created_at, id').filter(c => grants.some(g => g.client_id === c.id)))
      db.run('INSERT INTO oauth_client(id, name, redirect_uris, approved, created) VALUES (?,?,?,?,?)', [c.id, c.name, c.redirect_uris, ms(c.created_at), ms(c.created_at)]);
    for (const g of grants) {
      const a = m.agents.get(g.agent_id);
      if (!a) continue;
      const scope = /mcp:write|mcp:admin/.test(g.granted_scope ?? '') ? 'read write' : 'read';
      db.run('INSERT INTO oauth_token(hash, kind, agent, client, scope, expires) VALUES (?,?,?,?,?,?)', [g.token_hash, g.token_type, a, g.client_id, scope, ms(g.expires_at)]);
    }
    count('oauth_grants', grants.length, (db.query('SELECT count(*) AS c FROM oauth_token').get() as Row).c);
    if (!quiet) copyVectors(old, db, nOf);
    metaSet(db, 'gone', JSON.stringify(m.gone));
    metaSet(db, 'moved_from', JSON.stringify({schema, at: now, ws: Object.fromEntries([...m.ws].map(([k, v]) => [v, k]))}));
    metaSet(db, 'moved_seq', String((db.query("SELECT v FROM meta WHERE k = 'seq'").get() as Row).v));
    count('agents', m.agents.size, (db.query('SELECT count(*) AS c FROM agent').get() as Row).c);
  })();
  return m;
}

/** Vectors move without re-embedding when the 5.0 text hash equals the hash of the stored body. */
function copyVectors(old: Database, db: DB, nOf: Map<string, number>) {
  const put = db.query('INSERT INTO vec(n, chunk, hash, off, len, v) VALUES (?,?,?,?,?,?)');
  const body = db.query('SELECT hash FROM note WHERE n = ?');
  for (const e of old.query('SELECT note_id, text_hash FROM notes_embeddings').all() as Row[]) {
    const n = nOf.get(e.note_id);
    if (!n) continue;
    const h = (body.get(n) as {hash: Uint8Array}).hash;
    if (hex(h) !== e.text_hash) continue;
    for (const c of old.query('SELECT chunk_no, start_char, end_char, embedding FROM note_embedding_chunks WHERE note_id = ? ORDER BY chunk_no').all(e.note_id) as Row[])
      put.run(n, c.chunk_no, h, c.start_char, c.end_char - c.start_char, c.embedding);
  }
}

/** Files do not move: they are written to a folder with an inventory. */
function exportFiles(old: Database, dir: string, m: Map5) {
  const rows = old.query('SELECT id, workspace_id, folder, filename, mime, size, sha256, created_at FROM files').all() as Row[];
  if (!rows.length) return 0;
  fs.mkdirSync(path.join(dir, 'files'), {recursive: true, mode: 0o700});
  for (const r of rows) {
    const name = `${r.id}-${String(r.filename).replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 120)}`;
    const blob = (old.query('SELECT content FROM files WHERE id = ?').get(r.id) as {content: Uint8Array}).content;
    fs.writeFileSync(path.join(dir, 'files', name), blob, {mode: 0o600});
    m.gone[r.id] = 'file, exported to ' + path.join(dir, 'files', name);
  }
  fs.writeFileSync(path.join(dir, 'files.json'), JSON.stringify(rows, null, 1), {mode: 0o600});
  return rows.length;
}

/** Fingerprints of everything that moved, in a fixed order: equal runs give equal digests. */
export function digest(db: DB) {
  const h = new Bun.CryptoHasher('sha256');
  for (const [sql] of [['SELECT id || hex(vh) AS x FROM note ORDER BY id'], ['SELECT coalesce(old_id, n || \':\' || seq) || hex(vh) AS x FROM note_old ORDER BY 1'],
    ['SELECT id || hex(dedupe) AS x FROM mail ORDER BY id'], ['SELECT session || uid || hex(hash) AS x FROM turn ORDER BY session, uid']])
    for (const r of db.query(sql!).all() as {x: string}[]) h.update(r.x + '\n');
  return h.digest('hex');
}

function accept(old: Database, db: DB, m: Map5, src: string, schema: number, sha: string, files: number, t0: number): Report {
  const unresolved: string[] = [], mismatches: string[] = [];
  // Every old id resolves: to a note, an earlier version, a letter, an agent, or a recorded reason.
  const ids = (sql: string) => (old.query(sql).all() as {id: string}[]).map(r => r.id);
  const known = (id: string) => m.gone[id] || db.query('SELECT 1 FROM note WHERE id = ? UNION ALL SELECT 1 FROM note_old WHERE old_id = ? UNION ALL SELECT 1 FROM mail WHERE id = ? UNION ALL SELECT 1 FROM agent WHERE id = ?').get(id, id, id, id);
  for (const id of [...ids('SELECT id FROM notes'), ...ids('SELECT id FROM canons'), ...ids('SELECT id FROM agent_comm_messages'), ...ids('SELECT id FROM agents'),
    ...(schema === 57 ? ids('SELECT id FROM proposals') : [])]) if (!known(id)) unresolved.push(id);
  // Full rows read back: body hash and author of every note and letter as built from the 5.0 rows.
  const check = (sql: string) => {
    for (const r of db.query(sql).all() as {id: string; body: string; a: number}[]) {
      const want = m.expect.get(r.id);
      if (!want) { mismatches.push(`${r.id} has no source row`); continue; }
      if (want !== hex(sha256(r.body)) + ':' + r.a) mismatches.push(`${r.id} differs from its 5.0 row`);
    }
  };
  check('SELECT id, body, author AS a FROM note');
  check('SELECT id, body, sender AS a FROM mail');
  for (const k of ['notes', 'rules', 'proposals', 'mail', 'agents', 'oauth_grants']) { const [s, t] = m.counts[k] ?? [0, 0]; if (s !== t) mismatches.push(`${k}: ${s} in 5.0, ${t} moved`); }
  const turns = m.counts.turns ?? [0, 0];
  if (turns[0] !== turns[1] + m.refused) mismatches.push(`turns: ${turns[0]} in 5.0, ${turns[1]} moved, ${m.refused} refused`);
  // 30 control queries: the same live ids by full-text search on both sides, minus what did not move.
  const queries = (old.query("SELECT DISTINCT query_text AS q FROM recall_log WHERE length(query_text) BETWEEN 4 AND 80 ORDER BY id DESC LIMIT 30").all() as {q: string}[]).map(r => r.q);
  const differ: string[] = [];
  for (const q of queries) {
    const words = q.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.slice(0, 3);
    if (!words?.length) continue;
    const match = words.map(w => `"${w}"`).join(' AND ');
    const a = new Set((old.query('SELECT n.id FROM notes_fts f JOIN notes n ON n.rowid = f.rowid WHERE notes_fts MATCH ? AND n.deleted_at IS NULL').all(match) as {id: string}[])
      .map(r => r.id).filter(id => m.notes.has(id)));
    const b = new Set((db.query('SELECT note.id FROM note_fts JOIN note ON note.n = note_fts.rowid WHERE note_fts MATCH ?').all(match) as {id: string}[]).map(r => r.id));
    for (const id of a) if (!b.has(id)) { differ.push(`${q}: ${id}`); break; }
  }
  const f = fsck(db);
  return {source: src, schema, source_sha256: sha, counts: m.counts, redacted: m.redacted, refused_turns: m.refused, unresolved: unresolved.slice(0, 50),
    mismatches: mismatches.slice(0, 50), fsck: f, digest: digest(db), control: {queries: queries.length, differ}, files, ok: false, seconds: (performance.now() - t0) / 1000};
}
