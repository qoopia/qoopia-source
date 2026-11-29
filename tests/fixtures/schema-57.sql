CREATE TABLE schema_versions (
    version INTEGER PRIMARY KEY,
    description TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  role TEXT NOT NULL DEFAULT 'member',
  api_key_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'standard',
  api_key_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  last_seen TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, session_version INTEGER NOT NULL DEFAULT 0, tool_profile TEXT NOT NULL DEFAULT 'full'
  CHECK (tool_profile IN ('read-only', 'no-destructive', 'full')), principal_kind TEXT NOT NULL DEFAULT 'agent'
  CHECK(principal_kind IN ('human','agent','reporter')), authority_profile TEXT NOT NULL DEFAULT 'memory-worker'
  CHECK(authority_profile IN ('memory-reader','memory-worker','skill-author','skill-reviewer','runtime-reporter','owner')), policy_epoch INTEGER NOT NULL DEFAULT 1 CHECK(policy_epoch > 0), legacy_skill_access INTEGER NOT NULL DEFAULT 0 CHECK(legacy_skill_access IN (0,1)), memory_mode TEXT NOT NULL DEFAULT 'auto'
  CHECK(memory_mode IN ('auto','manual')), memory_mode_revision INTEGER NOT NULL DEFAULT 0, memory_mode_updated_at_ms INTEGER, memory_mode_actor_id TEXT, api_key_issued_at TEXT);
CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  agent_id TEXT REFERENCES agents(id),
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  project_id TEXT REFERENCES notes(id),
  task_bound_id TEXT REFERENCES notes(id),
  session_id TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  tags TEXT NOT NULL DEFAULT '[]',
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, visibility TEXT NOT NULL DEFAULT 'workspace'
  CHECK (visibility IN ('workspace', 'private')), updated_at_ms INTEGER NOT NULL DEFAULT 0, valid_from        TEXT, valid_until       TEXT, invalidated_at    TEXT, subject_key       TEXT, supersedes_id     TEXT REFERENCES notes(id), created_at_ms     INTEGER, valid_from_ms     INTEGER, valid_until_ms    INTEGER, invalidated_at_ms INTEGER);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  agent_id TEXT REFERENCES agents(id),
  title TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  task_bound_id TEXT REFERENCES notes(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_active TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE TABLE session_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  session_id TEXT NOT NULL REFERENCES sessions(id),
  agent_id TEXT REFERENCES agents(id),
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
  content TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  token_count INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, ingest_uuid TEXT);
CREATE TABLE summaries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  session_id TEXT NOT NULL REFERENCES sessions(id),
  agent_id TEXT REFERENCES agents(id),
  content TEXT NOT NULL,
  msg_start_id INTEGER NOT NULL,
  msg_end_id INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  token_count INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE TABLE activity (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  agent_id TEXT REFERENCES agents(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  project_id TEXT REFERENCES notes(id),
  summary TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, visibility TEXT NOT NULL DEFAULT 'workspace'
  CHECK (visibility IN ('workspace', 'private')), origin_host TEXT NOT NULL DEFAULT '');
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  agent_id TEXT REFERENCES agents(id),
  client_secret_hash TEXT NOT NULL,
  redirect_uris TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, workspace_id TEXT);
CREATE TABLE oauth_tokens (
  token_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  token_type TEXT NOT NULL CHECK (token_type IN ('access', 'refresh', 'code')),
  code_challenge TEXT,
  code_challenge_method TEXT,
  redirect_uri TEXT,
  expires_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, granted_scope TEXT, resource TEXT);
CREATE TABLE idempotency_keys (
  key_hash TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  response TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  expires_at TEXT NOT NULL
);
CREATE TABLE claude_code_agents (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL REFERENCES workspaces(id),
  agent_id         TEXT NOT NULL REFERENCES agents(id),
  cwd_prefix       TEXT NOT NULL,
  autosession_enabled INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE(workspace_id, cwd_prefix)
);
CREATE TABLE notes_embeddings (
  note_id      TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  -- Float32Array packed little-endian. Length must equal dim * 4 bytes.
  embedding    BLOB NOT NULL,
  dim          INTEGER NOT NULL,
  -- Model identifier — lets us detect & rebuild when the embedder changes
  -- (e.g. bge-m3 → multilingual-e5). recall() filters on the active model.
  model        TEXT NOT NULL,
  embedded_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  -- text_hash lets backfill skip notes whose text is unchanged since the
  -- last embed (handles the updateNote path without re-embedding when
  -- only metadata changed). sha256(text) hex.
  text_hash    TEXT NOT NULL,
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
);
CREATE TABLE consent_tickets (
  id                    TEXT PRIMARY KEY,
  client_id             TEXT NOT NULL,
  workspace_id          TEXT NOT NULL,
  redirect_uri          TEXT NOT NULL,
  code_challenge        TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL,
  scope                 TEXT NOT NULL DEFAULT '',
  state                 TEXT NOT NULL DEFAULT '',
  approved_by_agent_id  TEXT,
  denied                INTEGER NOT NULL DEFAULT 0,
  redeemed              INTEGER NOT NULL DEFAULT 0,
  approve_nonce         TEXT NOT NULL,
  created_at            TEXT NOT NULL,
  expires_at            TEXT NOT NULL, resource TEXT,
  FOREIGN KEY (client_id) REFERENCES oauth_clients(id) ON DELETE CASCADE
);
CREATE TABLE agent_comm_sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by_agent_id TEXT NOT NULL REFERENCES agents(id),
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  closed_at TEXT
, idempotency_key TEXT);
CREATE TABLE agent_comm_messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES agent_comm_sessions(id) ON DELETE CASCADE,
  sender_agent_id TEXT NOT NULL REFERENCES agents(id),
  recipient_agent_id TEXT NOT NULL REFERENCES agents(id),
  kind TEXT NOT NULL CHECK (kind IN ('request','ack','reply','status','system')),
  body TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  delivered_at TEXT,
  parent_message_id TEXT REFERENCES agent_comm_messages(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, idempotency_key TEXT);
CREATE TABLE agent_wake_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  target_agent_id TEXT NOT NULL REFERENCES agents(id),
  session_id TEXT NOT NULL REFERENCES agent_comm_sessions(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES agent_comm_messages(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'qoopia',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','delivered','failed','ignored')),
  payload TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  delivered_at TEXT
, attempt_count INTEGER NOT NULL DEFAULT 0, last_attempt_at TEXT, next_attempt_at TEXT, last_error TEXT);
CREATE TABLE wake_slo_probes (
  probe_id         INTEGER PRIMARY KEY AUTOINCREMENT,
  direction        TEXT NOT NULL CHECK (direction IN ('C2L','L2C')),
  started_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  wake_attempted   INTEGER NOT NULL DEFAULT 0 CHECK (wake_attempted IN (0,1)),
  wake_ok          INTEGER NOT NULL DEFAULT 0 CHECK (wake_ok IN (0,1)),
  delivery_latency_ms   INTEGER,
  reply_latency_ms INTEGER,
  status           TEXT NOT NULL CHECK (status IN ('ok','failed')),
  error_class      TEXT CHECK (error_class IN (
                     'wake_push_failed',
                     'ack_timeout',
                     'reply_timeout',
                     'error_envelope',
                     'protocol_mismatch',
                     'unexplained_hang'
                   )),
  session_id       TEXT
);
CREATE TABLE recall_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  caller_agent  TEXT    NOT NULL,
  workspace_id  TEXT    NOT NULL,
  query_text    TEXT    NOT NULL,
  top_k         INTEGER NOT NULL,
  result_ids    TEXT    NOT NULL,
  result_scores TEXT    NOT NULL,
  latency_ms    INTEGER NOT NULL,
  backend_path  TEXT    NOT NULL CHECK (backend_path IN ('fts','vector','hybrid','deep','deep_llm')),
  scope         TEXT,
  deep_used     INTEGER NOT NULL DEFAULT 0 CHECK (deep_used IN (0,1)),
  error_class   TEXT
);
CREATE TABLE sync_conflict_queue (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  table_name      TEXT    NOT NULL,
  row_id          TEXT    NOT NULL,
  direction       TEXT    NOT NULL CHECK (direction IN ('M2C','C2M')),
  local_updated_at_ms  INTEGER NOT NULL,
  remote_updated_at_ms INTEGER NOT NULL,
  local_hash      TEXT    NOT NULL,
  remote_hash     TEXT    NOT NULL,
  field_diff_summary TEXT NOT NULL,
  status          TEXT    NOT NULL CHECK (status IN
                    ('pending','resolved_local','resolved_remote',
                     'resolved_manual','dismissed')) DEFAULT 'pending',
  resolved_at     TEXT,
  resolved_by     TEXT,
  resolution_note TEXT
);
CREATE TABLE sync_applied_hashes (
  hash          TEXT PRIMARY KEY,
  table_name    TEXT NOT NULL,
  row_id        TEXT NOT NULL,
  applied_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  direction     TEXT NOT NULL CHECK (direction IN ('M2C','C2M'))
);
CREATE TABLE entity_pages (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  type          TEXT NOT NULL CHECK (type IN (
    'person', 'agent', 'machine', 'service', 'project',
    'protocol', 'incident', 'skill', 'knowledge'
  )),
  slug          TEXT NOT NULL,
  title         TEXT NOT NULL,
  summary       TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN (
    'active', 'archived', 'deprecated'
  )),
  metadata      TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), authority_private INTEGER NOT NULL DEFAULT 0 CHECK(authority_private IN (0,1)), authority_owner_id TEXT REFERENCES agents(id),
  UNIQUE (workspace_id, slug)
);
CREATE TABLE entity_embeddings (
  entity_id     TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL,
  embedding     BLOB NOT NULL,
  dim           INTEGER NOT NULL,
  model         TEXT NOT NULL,
  embedded_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  text_hash     TEXT NOT NULL,
  FOREIGN KEY (entity_id) REFERENCES entity_pages(id) ON DELETE CASCADE
);
CREATE TABLE entity_links (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  source_entity_id  TEXT NOT NULL,
  target_entity_id  TEXT NOT NULL,
  relation_type     TEXT NOT NULL,
  confidence        REAL NOT NULL DEFAULT 1.0,
  source            TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (source_entity_id <> target_entity_id),
  UNIQUE (source_entity_id, target_entity_id, relation_type)
);
CREATE TABLE files (
  id                   TEXT PRIMARY KEY,                                    -- ULID
  workspace_id         TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_agent_id       TEXT NOT NULL REFERENCES agents(id),                 -- folder owner (Askhat)
  folder               TEXT NOT NULL DEFAULT 'inbox',
  filename             TEXT NOT NULL,
  mime                 TEXT NOT NULL DEFAULT 'application/octet-stream',
  size                 INTEGER NOT NULL,
  sha256               TEXT NOT NULL,
  content              BLOB NOT NULL,
  text_excerpt         TEXT,                                               -- extracted text (md/txt/docx/pdf), nullable
  uploaded_by_agent_id TEXT NOT NULL REFERENCES agents(id),
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), extraction_status TEXT NOT NULL DEFAULT 'unknown',
  UNIQUE (workspace_id, folder, filename)
);
CREATE TABLE note_relations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  source_note_id TEXT NOT NULL,
  target_note_id TEXT NOT NULL,
  relation_type TEXT NOT NULL CHECK (relation_type IN (
    'supersedes', 'conflicts_with', 'supports', 'derived_from'
  )),
  created_by_agent_id TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata) AND length(metadata) <= 16384),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (workspace_id, source_note_id, target_note_id, relation_type),
  CHECK (source_note_id <> target_note_id),
  CHECK (relation_type <> 'conflicts_with' OR source_note_id < target_note_id),
  FOREIGN KEY (source_note_id, workspace_id)
    REFERENCES notes(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (target_note_id, workspace_id)
    REFERENCES notes(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_agent_id, workspace_id)
    REFERENCES agents(id, workspace_id) ON DELETE RESTRICT
);
CREATE TABLE note_provenance (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  note_id TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN (
    'session_message', 'file', 'activity', 'note', 'agentcomm_message', 'manual'
  )),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 512),
  source_locator TEXT CHECK (source_locator IS NULL OR length(source_locator) <= 2048),
  source_hash TEXT NOT NULL CHECK (
    length(source_hash) = 64 AND source_hash NOT GLOB '*[^0-9a-f]*'
  ),
  confidence REAL NOT NULL CHECK (confidence >= 0.0 AND confidence <= 1.0),
  created_by_agent_id TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata) AND length(metadata) <= 16384),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (workspace_id, note_id, source_kind, source_id),
  FOREIGN KEY (note_id, workspace_id)
    REFERENCES notes(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_agent_id, workspace_id)
    REFERENCES agents(id, workspace_id) ON DELETE RESTRICT
);
CREATE TABLE memory_lifecycle (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  note_id TEXT NOT NULL,
  last_recalled_at TEXT,
  recall_count INTEGER NOT NULL DEFAULT 0 CHECK (recall_count >= 0),
  last_confirmed_at TEXT,
  confirmation_count INTEGER NOT NULL DEFAULT 0 CHECK (confirmation_count >= 0),
  owner_pinned INTEGER NOT NULL DEFAULT 0 CHECK (owner_pinned IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (workspace_id, note_id),
  FOREIGN KEY (note_id, workspace_id)
    REFERENCES notes(id, workspace_id) ON DELETE RESTRICT
);
CREATE TABLE extraction_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL,
  source_start_id INTEGER NOT NULL CHECK (source_start_id > 0),
  source_end_id INTEGER NOT NULL CHECK (source_end_id >= source_start_id),
  source_range_hash TEXT NOT NULL CHECK (
    length(source_range_hash) = 64 AND source_range_hash NOT GLOB '*[^0-9a-f]*'
  ),
  extractor_version TEXT NOT NULL CHECK (length(extractor_version) BETWEEN 1 AND 100),
  prompt_hash TEXT NOT NULL CHECK (
    length(prompt_hash) = 64 AND prompt_hash NOT GLOB '*[^0-9a-f]*'
  ),
  status TEXT NOT NULL CHECK (status IN (
    'queued', 'running', 'review', 'completed', 'failed', 'cancelled'
  )),
  initiated_by_agent_id TEXT NOT NULL,
  candidate_count INTEGER NOT NULL DEFAULT 0 CHECK (candidate_count >= 0),
  accepted_count INTEGER NOT NULL DEFAULT 0 CHECK (accepted_count >= 0),
  rejected_count INTEGER NOT NULL DEFAULT 0 CHECK (rejected_count >= 0),
  error_code TEXT CHECK (error_code IS NULL OR length(error_code) <= 200),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT,
  UNIQUE (workspace_id, session_id, extractor_version, source_range_hash),
  UNIQUE (id, workspace_id),
  FOREIGN KEY (session_id, workspace_id)
    REFERENCES sessions(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (initiated_by_agent_id, workspace_id)
    REFERENCES agents(id, workspace_id) ON DELETE RESTRICT
);
CREATE TABLE extraction_candidates (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  run_id TEXT NOT NULL,
  proposed_text TEXT NOT NULL CHECK (length(proposed_text) BETWEEN 1 AND 16384),
  proposed_type TEXT NOT NULL CHECK (proposed_type IN (
    'note', 'task', 'deal', 'contact', 'finance', 'project',
    'memory', 'rule', 'knowledge', 'context', 'decision'
  )),
  proposed_tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(proposed_tags) AND length(proposed_tags) <= 16384),
  proposed_entities TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(proposed_entities) AND length(proposed_entities) <= 16384),
  source_message_ids TEXT NOT NULL CHECK (json_valid(source_message_ids) AND length(source_message_ids) <= 16384),
  confidence REAL NOT NULL CHECK (confidence >= 0.0 AND confidence <= 1.0),
  dedup_note_id TEXT,
  conflict_note_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(conflict_note_ids) AND length(conflict_note_ids) <= 16384),
  risk_flags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(risk_flags) AND length(risk_flags) <= 4096),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'accepted', 'edited', 'rejected', 'expired', 'failed'
  )),
  accepted_note_id TEXT,
  reviewed_by_agent_id TEXT,
  reviewed_at TEXT,
  review_reason_code TEXT CHECK (review_reason_code IS NULL OR length(review_reason_code) <= 100),
  review_version INTEGER NOT NULL DEFAULT 0 CHECK (review_version >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (run_id, workspace_id)
    REFERENCES extraction_runs(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (dedup_note_id, workspace_id)
    REFERENCES notes(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (accepted_note_id, workspace_id)
    REFERENCES notes(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (reviewed_by_agent_id, workspace_id)
    REFERENCES agents(id, workspace_id) ON DELETE RESTRICT,
  CHECK ((status IN ('accepted', 'edited') AND accepted_note_id IS NOT NULL) OR
         (status NOT IN ('accepted', 'edited') AND accepted_note_id IS NULL))
);
CREATE TABLE recall_traces (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  caller_agent_id TEXT NOT NULL,
  query_hash TEXT NOT NULL CHECK (
    length(query_hash) = 64 AND query_hash NOT GLOB '*[^0-9a-f]*'
  ),
  mode TEXT NOT NULL CHECK (length(mode) BETWEEN 1 AND 100),
  options TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(options) AND length(options) <= 4096),
  pipeline_version TEXT NOT NULL CHECK (length(pipeline_version) BETWEEN 1 AND 100),
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  result_count INTEGER NOT NULL CHECK (result_count >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  UNIQUE (id, workspace_id),
  FOREIGN KEY (caller_agent_id, workspace_id)
    REFERENCES agents(id, workspace_id) ON DELETE RESTRICT
);
CREATE TABLE recall_trace_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  trace_id TEXT NOT NULL,
  result_kind TEXT NOT NULL CHECK (result_kind IN (
    'note', 'entity', 'activity', 'session_message'
  )),
  result_id TEXT NOT NULL,
  note_id TEXT,
  source_channel TEXT NOT NULL CHECK (source_channel IN (
    'fts5', 'vector', 'both', 'activity_fts', 'session_fts'
  )),
  fts_rank INTEGER CHECK (fts_rank IS NULL OR fts_rank > 0),
  vector_rank INTEGER CHECK (vector_rank IS NULL OR vector_rank > 0),
  fts_score REAL,
  vector_score REAL,
  rrf_score REAL NOT NULL,
  rerank_score REAL,
  lifecycle_factor REAL NOT NULL DEFAULT 1.0 CHECK (lifecycle_factor BETWEEN 0.85 AND 1.15),
  governance_factor REAL NOT NULL DEFAULT 1.0 CHECK (governance_factor BETWEEN 1.0 AND 1.05),
  relation_factor REAL NOT NULL DEFAULT 1.0 CHECK (relation_factor BETWEEN 0.90 AND 1.0),
  final_score REAL NOT NULL,
  final_rank INTEGER NOT NULL CHECK (final_rank > 0),
  reason_codes TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(reason_codes) AND length(reason_codes) <= 4096),
  UNIQUE (workspace_id, trace_id, result_kind, result_id),
  UNIQUE (workspace_id, trace_id, final_rank),
  CHECK ((result_kind = 'note' AND note_id = result_id) OR
         (result_kind <> 'note' AND note_id IS NULL)),
  FOREIGN KEY (trace_id, workspace_id)
    REFERENCES recall_traces(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (note_id, workspace_id)
    REFERENCES notes(id, workspace_id) ON DELETE RESTRICT
);
CREATE TABLE recall_feedback (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  note_id TEXT NOT NULL,
  trace_id TEXT,
  actor_agent_id TEXT NOT NULL,
  feedback TEXT NOT NULL CHECK (feedback IN (
    'helpful', 'not_helpful', 'stale', 'incorrect', 'confirm', 'pin', 'unpin'
  )),
  reason_code TEXT CHECK (reason_code IS NULL OR length(reason_code) <= 100),
  reason_text TEXT CHECK (reason_text IS NULL OR length(reason_text) <= 500),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (workspace_id, actor_agent_id, idempotency_key),
  FOREIGN KEY (note_id, workspace_id)
    REFERENCES notes(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (trace_id, workspace_id)
    REFERENCES recall_traces(id, workspace_id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_agent_id, workspace_id)
    REFERENCES agents(id, workspace_id) ON DELETE RESTRICT
);
CREATE TABLE note_temporal_provenance (
  note_id               TEXT PRIMARY KEY,
  workspace_id          TEXT NOT NULL,
  invalidated_at_source TEXT,
  valid_until_source    TEXT,
  valid_until_inferred  INTEGER NOT NULL DEFAULT 0 CHECK (valid_until_inferred IN (0,1)),
  backfill_class        TEXT,
  skipped_reason        TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE RESTRICT
);
CREATE TABLE authority_instance (id TEXT PRIMARY KEY CHECK(id='local'), instance_id TEXT NOT NULL UNIQUE);
CREATE TABLE workspace_owners (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL UNIQUE REFERENCES workspaces(id),
  actor_id TEXT NOT NULL, origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1,
  created_at_ms INTEGER NOT NULL,
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id)
);
CREATE TABLE authority_commands (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  operation TEXT NOT NULL, key_digest TEXT NOT NULL, request_digest TEXT NOT NULL,
  subject_id TEXT NOT NULL, response_json TEXT NOT NULL CHECK(json_valid(response_json)),
  UNIQUE(workspace_id,actor_id,operation,key_digest),
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id)
);
CREATE TABLE authority_events (
  event_seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  command_id TEXT NOT NULL REFERENCES authority_commands(id) DEFERRABLE INITIALLY DEFERRED,
  kind TEXT NOT NULL, subject_id TEXT NOT NULL, details_json TEXT NOT NULL CHECK(json_valid(details_json)),
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id)
);
CREATE TABLE agent_pairings (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1, updated_at_ms INTEGER NOT NULL,
  code_digest TEXT NOT NULL UNIQUE, name TEXT NOT NULL, profile TEXT NOT NULL,
  principal_kind TEXT NOT NULL CHECK(principal_kind IN ('agent','reporter')),
  target_agent_id TEXT, runtime_id TEXT NOT NULL, expires_at_ms INTEGER NOT NULL, policy_epoch INTEGER NOT NULL,
  redeemed_agent_id TEXT, revoked_at_ms INTEGER,
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id),
  FOREIGN KEY(target_agent_id,workspace_id) REFERENCES agents(id,workspace_id),
  FOREIGN KEY(redeemed_agent_id,workspace_id) REFERENCES agents(id,workspace_id)
);
CREATE TABLE runtime_registrations (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1, updated_at_ms INTEGER NOT NULL,
  target_agent_id TEXT NOT NULL, runtime_id TEXT NOT NULL, reporter_id TEXT, runtime_kind TEXT CHECK(runtime_kind IN ('codex','claude_code')), runtime_version TEXT, platform TEXT, capabilities_json TEXT NOT NULL DEFAULT '{}', managed_root TEXT,
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id),
  FOREIGN KEY(target_agent_id,workspace_id) REFERENCES agents(id,workspace_id),
  FOREIGN KEY(reporter_id,workspace_id) REFERENCES agents(id,workspace_id),
  UNIQUE(workspace_id,target_agent_id,runtime_id)
);
CREATE TABLE skill_drafts (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, updated_at_ms INTEGER NOT NULL, skill_id TEXT NOT NULL UNIQUE,
  parent_skill_id TEXT, head_revision_id TEXT,
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id),
  FOREIGN KEY(skill_id,workspace_id) REFERENCES entity_pages(id,workspace_id),
  FOREIGN KEY(parent_skill_id,workspace_id) REFERENCES entity_pages(id,workspace_id),
  FOREIGN KEY(head_revision_id,workspace_id) REFERENCES skill_draft_revisions(id,workspace_id) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE(id,workspace_id)
);
CREATE TABLE skill_draft_revisions (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  draft_id TEXT NOT NULL, revision_no INTEGER NOT NULL, parent_revision_id TEXT,
  source_refs TEXT NOT NULL CHECK(json_valid(source_refs)), source_digest TEXT,
  content_json TEXT NOT NULL CHECK(json_valid(content_json)), content_digest TEXT NOT NULL,
  compiler_version TEXT NOT NULL, missing_requirements TEXT NOT NULL CHECK(json_valid(missing_requirements)),
  original_revision_id TEXT, original_digest TEXT, original_compiler_version TEXT,
  legacy_runbook_json TEXT CHECK(legacy_runbook_json IS NULL OR json_valid(legacy_runbook_json)),
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id),
  FOREIGN KEY(draft_id,workspace_id) REFERENCES skill_drafts(id,workspace_id),
  FOREIGN KEY(parent_revision_id,workspace_id) REFERENCES skill_draft_revisions(id,workspace_id),
  UNIQUE(draft_id,revision_no), UNIQUE(id,workspace_id)
);
CREATE TABLE skill_versions (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  skill_id TEXT NOT NULL, version_label TEXT NOT NULL, candidate_digest TEXT NOT NULL,
  content_digest TEXT NOT NULL, package_digest TEXT, original_format TEXT NOT NULL,
  manifest_schema TEXT NOT NULL, publisher_key_id TEXT, signature_ref TEXT,
  source_revision_id TEXT, lineage_refs TEXT NOT NULL CHECK(json_valid(lineage_refs)), license TEXT NOT NULL,
  descriptor_json TEXT NOT NULL CHECK(json_valid(descriptor_json)), members_json TEXT NOT NULL CHECK(json_valid(members_json)),
  package_bytes BLOB, status TEXT NOT NULL CHECK(status IN ('candidate','sealed','legacy_revision','legacy_immutable')),
  sealed_at_ms INTEGER,
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id),
  FOREIGN KEY(skill_id,workspace_id) REFERENCES entity_pages(id,workspace_id),
  FOREIGN KEY(source_revision_id,workspace_id) REFERENCES skill_draft_revisions(id,workspace_id),
  UNIQUE(skill_id,version_label), UNIQUE(id,workspace_id)
);
CREATE TABLE skill_approvals (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  version_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('content_review','local_use','high_risk_adoption','publish_export')),
  candidate_digest TEXT NOT NULL, package_digest TEXT, actor_role TEXT NOT NULL,
  decision TEXT NOT NULL CHECK(decision IN ('approve','reject')), evidence_class TEXT NOT NULL,
  capability_scope TEXT NOT NULL, target_scope TEXT NOT NULL, target_agent_id TEXT, runtime_id TEXT,
  operation_id TEXT, expires_at_ms INTEGER NOT NULL, policy_version INTEGER NOT NULL,
  evidence_refs TEXT NOT NULL CHECK(json_valid(evidence_refs)),
  decision_revision INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id),
  FOREIGN KEY(version_id,workspace_id) REFERENCES skill_versions(id,workspace_id),
  FOREIGN KEY(target_agent_id,workspace_id) REFERENCES agents(id,workspace_id)
);
CREATE TABLE publisher_keys (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
  origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
  kid TEXT NOT NULL, public_key TEXT NOT NULL, revoked_at_ms INTEGER,
  FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id), UNIQUE(workspace_id,kid)
);
CREATE TABLE migration_runs (
  id TEXT PRIMARY KEY, origin_instance_id TEXT NOT NULL UNIQUE, source_kind TEXT NOT NULL,
  source_digest TEXT NOT NULL, source_schema INTEGER NOT NULL, mapping_version INTEGER NOT NULL,
  build_sha TEXT NOT NULL, mapping_digest TEXT NOT NULL, stage TEXT NOT NULL, last_batch INTEGER NOT NULL DEFAULT 0,
  created_at_ms INTEGER NOT NULL, report_json TEXT NOT NULL
);
CREATE TABLE migration_origins (
  origin_instance_id TEXT NOT NULL REFERENCES migration_runs(origin_instance_id), source_type TEXT NOT NULL,
  source_id TEXT NOT NULL, workspace_id TEXT NOT NULL REFERENCES workspaces(id), local_type TEXT NOT NULL,
  local_id TEXT NOT NULL, original_row BLOB NOT NULL, row_digest TEXT NOT NULL, disposition TEXT NOT NULL,
  PRIMARY KEY(origin_instance_id,source_type,source_id)
);
CREATE TABLE memory_event_outbox (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'candidate_proposed', 'candidate_reviewed', 'note_superseded',
    'feedback_recorded', 'export_created', 'import_planned', 'conflict_detected', 'authority_command'
  )),
  aggregate_kind TEXT NOT NULL CHECK (length(aggregate_kind) BETWEEN 1 AND 100),
  aggregate_id TEXT NOT NULL CHECK (length(aggregate_id) BETWEEN 1 AND 512),
  payload TEXT NOT NULL CHECK (json_valid(payload) AND length(payload) <= 16384),
  destination_id TEXT CHECK (destination_id IS NULL OR length(destination_id) <= 200),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN (
    'pending', 'leased', 'delivered', 'failed', 'dead_letter'
  )),
  lease_owner TEXT CHECK (lease_owner IS NULL OR length(lease_owner) <= 200),
  lease_expires_at TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at TEXT,
  last_error_code TEXT CHECK (last_error_code IS NULL OR length(last_error_code) <= 200),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  delivered_at TEXT,
  UNIQUE (workspace_id, idempotency_key),
  CHECK ((state = 'delivered' AND delivered_at IS NOT NULL) OR
         (state <> 'delivered' AND delivered_at IS NULL))
);
CREATE TABLE skill_captures (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 source_kind TEXT NOT NULL, source_digest TEXT NOT NULL, source_refs TEXT NOT NULL,
 redaction_report TEXT NOT NULL, draft_id TEXT, outcome TEXT NOT NULL,
 FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id),
 FOREIGN KEY(draft_id,workspace_id) REFERENCES skill_drafts(id,workspace_id),
 UNIQUE(workspace_id,actor_id,source_kind,source_digest)
);
CREATE TABLE skill_assignments (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 updated_at_ms INTEGER NOT NULL, revision INTEGER NOT NULL, epoch INTEGER NOT NULL,
 runtime_id TEXT NOT NULL REFERENCES runtime_registrations(id), target_agent_id TEXT NOT NULL,
 target_scope TEXT NOT NULL, slot TEXT NOT NULL, version_id TEXT NOT NULL, package_digest TEXT NOT NULL,
 desired_state TEXT NOT NULL CHECK(desired_state IN ('active','paused','revoked')),
 approval_id TEXT NOT NULL REFERENCES skill_approvals(id), consent_id TEXT REFERENCES skill_approvals(id),
 adoption_operation_id TEXT NOT NULL, expires_at_ms INTEGER NOT NULL, owner_epoch INTEGER NOT NULL,
 FOREIGN KEY(actor_id,workspace_id) REFERENCES agents(id,workspace_id),
 FOREIGN KEY(target_agent_id,workspace_id) REFERENCES agents(id,workspace_id),
 FOREIGN KEY(version_id,workspace_id) REFERENCES skill_versions(id,workspace_id),
 UNIQUE(runtime_id,target_scope,slot), UNIQUE(id,workspace_id)
);
CREATE TABLE skill_assignment_revisions (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 assignment_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot_json TEXT NOT NULL,
 command_id TEXT NOT NULL REFERENCES authority_commands(id) DEFERRABLE INITIALLY DEFERRED,
 reason TEXT NOT NULL, FOREIGN KEY(assignment_id,workspace_id) REFERENCES skill_assignments(id,workspace_id),
 UNIQUE(assignment_id,revision)
);
CREATE TABLE skill_lifecycle_events (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 version_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('deprecate','revoke','supersede')),
 successor_id TEXT, reason TEXT NOT NULL,
 FOREIGN KEY(version_id,workspace_id) REFERENCES skill_versions(id,workspace_id),
 FOREIGN KEY(successor_id,workspace_id) REFERENCES skill_versions(id,workspace_id)
);
CREATE TABLE session_loadouts (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 runtime_id TEXT NOT NULL REFERENCES runtime_registrations(id), native_session_ref TEXT NOT NULL,
 qoopia_session_id TEXT NOT NULL REFERENCES sessions(id), runtime_kind TEXT NOT NULL, runtime_version TEXT NOT NULL,
 capabilities_digest TEXT NOT NULL, policy_snapshot_digest TEXT NOT NULL, snapshot_digest TEXT NOT NULL,
 UNIQUE(runtime_id,native_session_ref), UNIQUE(id,workspace_id)
);
CREATE TABLE session_loadout_entries (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 loadout_id TEXT NOT NULL, assignment_id TEXT NOT NULL, version_id TEXT NOT NULL,
 candidate_digest TEXT NOT NULL, package_digest TEXT NOT NULL, projection_digest TEXT NOT NULL,
 renderer_version TEXT NOT NULL, slot TEXT NOT NULL, assignment_snapshot TEXT NOT NULL,
 FOREIGN KEY(loadout_id,workspace_id) REFERENCES session_loadouts(id,workspace_id),
 FOREIGN KEY(assignment_id,workspace_id) REFERENCES skill_assignments(id,workspace_id),
 FOREIGN KEY(version_id,workspace_id) REFERENCES skill_versions(id,workspace_id),
 UNIQUE(loadout_id,slot), UNIQUE(id,workspace_id)
);
CREATE TABLE skill_runs (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 loadout_id TEXT NOT NULL, entry_id TEXT NOT NULL, version_id TEXT NOT NULL,
 attempt_id TEXT NOT NULL, objective TEXT NOT NULL, evaluator_json TEXT NOT NULL,
 environment_digest TEXT NOT NULL, authorization_expires_at_ms INTEGER NOT NULL,
 FOREIGN KEY(loadout_id,workspace_id) REFERENCES session_loadouts(id,workspace_id),
 FOREIGN KEY(entry_id,workspace_id) REFERENCES session_loadout_entries(id,workspace_id),
 FOREIGN KEY(version_id,workspace_id) REFERENCES skill_versions(id,workspace_id), UNIQUE(id,workspace_id),
 UNIQUE(loadout_id,entry_id,attempt_id)
);
CREATE TABLE runtime_observations (
 event_seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 loadout_id TEXT NOT NULL, entry_id TEXT NOT NULL, run_id TEXT, event_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('projection_readback','runtime_receipt','observed_execution','closed')),
 evidence_json TEXT NOT NULL, evidence_digest TEXT NOT NULL, stale INTEGER NOT NULL CHECK(stale IN (0,1)),
 observed_at_ms INTEGER NOT NULL,
 FOREIGN KEY(loadout_id,workspace_id) REFERENCES session_loadouts(id,workspace_id),
 FOREIGN KEY(entry_id,workspace_id) REFERENCES session_loadout_entries(id,workspace_id),
 FOREIGN KEY(run_id,workspace_id) REFERENCES skill_runs(id,workspace_id),
 UNIQUE(actor_id,event_id)
);
CREATE TABLE skill_outcomes (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 run_id TEXT NOT NULL, version_id TEXT NOT NULL, revision INTEGER NOT NULL, supersedes_id TEXT REFERENCES skill_outcomes(id),
 status TEXT NOT NULL CHECK(status IN ('succeeded','failed','partial','unknown','cancelled')),
 evidence_class TEXT NOT NULL CHECK(evidence_class IN ('self_report','verified_outcome')),
 assertions_json TEXT NOT NULL, evidence_digest TEXT NOT NULL, stale INTEGER NOT NULL,
 FOREIGN KEY(run_id,workspace_id) REFERENCES skill_runs(id,workspace_id),
 FOREIGN KEY(version_id,workspace_id) REFERENCES skill_versions(id,workspace_id), UNIQUE(run_id,actor_id,revision)
);
CREATE TABLE skill_ratings (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id), actor_id TEXT NOT NULL,
 origin_instance_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1, created_at_ms INTEGER NOT NULL,
 run_id TEXT NOT NULL, version_id TEXT NOT NULL, revision INTEGER NOT NULL, score INTEGER NOT NULL CHECK(score BETWEEN 1 AND 5),
 reason TEXT NOT NULL, FOREIGN KEY(run_id,workspace_id) REFERENCES skill_runs(id,workspace_id),
 FOREIGN KEY(version_id,workspace_id) REFERENCES skill_versions(id,workspace_id), UNIQUE(actor_id,run_id,version_id,revision)
);
CREATE TABLE skill_import_resolutions (
 origin_instance_id TEXT NOT NULL, source_type TEXT NOT NULL, source_id TEXT NOT NULL,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id), assignment_id TEXT REFERENCES skill_assignments(id),
 decision TEXT NOT NULL, command_id TEXT NOT NULL REFERENCES authority_commands(id) DEFERRABLE INITIALLY DEFERRED,
 PRIMARY KEY(origin_instance_id,source_type,source_id),
 FOREIGN KEY(origin_instance_id,source_type,source_id) REFERENCES migration_origins(origin_instance_id,source_type,source_id)
);
CREATE TABLE note_embedding_chunks (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  chunk_no INTEGER NOT NULL CHECK(chunk_no >= 0),
  start_char INTEGER NOT NULL CHECK(start_char >= 0),
  end_char INTEGER NOT NULL CHECK(end_char > start_char),
  embedding BLOB NOT NULL,
  PRIMARY KEY(note_id,chunk_no)
);
CREATE TABLE bridge_identities (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
  owner_id TEXT NOT NULL REFERENCES agents(id),
  agent_id TEXT REFERENCES agents(id),
  peer_id TEXT NOT NULL UNIQUE,
  keys_json TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);
CREATE TABLE bridges (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  id TEXT NOT NULL,
  relay TEXT NOT NULL,
  owner_peer TEXT NOT NULL,
  name TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('creating','pending','active','left','removed')),
  roster_json TEXT,
  checked_at_ms INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY(workspace_id,id)
);
CREATE TABLE bridge_materials (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('outgoing','received')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('note','file','skill')),
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  content BLOB NOT NULL,
  version TEXT NOT NULL,
  author_id TEXT NOT NULL REFERENCES agents(id),
  source_json TEXT NOT NULL DEFAULT '{}',
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY(workspace_id,id)
);
CREATE TABLE bridge_publications (
  workspace_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  material_id TEXT NOT NULL,
  auto_send INTEGER NOT NULL DEFAULT 0 CHECK(auto_send IN (0,1)),
  approved_by TEXT NOT NULL REFERENCES agents(id),
  approved_at_ms INTEGER NOT NULL,
  PRIMARY KEY(workspace_id,group_id,material_id),
  FOREIGN KEY(workspace_id,group_id) REFERENCES bridges(workspace_id,id),
  FOREIGN KEY(workspace_id,material_id) REFERENCES bridge_materials(workspace_id,id)
);
CREATE TABLE bridge_catalogues (
  workspace_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  items_json TEXT NOT NULL,
  received_at_ms INTEGER NOT NULL,
  PRIMARY KEY(workspace_id,group_id,peer_id),
  FOREIGN KEY(workspace_id,group_id) REFERENCES bridges(workspace_id,id)
);
CREATE TABLE bridge_requests (
  workspace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('outgoing','incoming')),
  material_id TEXT NOT NULL,
  version TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('requested','approved','skipped','received','cancelled')),
  decision_by TEXT REFERENCES agents(id),
  received_id TEXT,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,group_id) REFERENCES bridges(workspace_id,id)
);
CREATE TABLE bridge_outbox (
  workspace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  to_peer TEXT NOT NULL,
  kind TEXT NOT NULL,
  body_json TEXT NOT NULL,
  packet TEXT,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','acknowledged','cancelled')),
  attempted_at_ms INTEGER NOT NULL DEFAULT 0,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,group_id) REFERENCES bridges(workspace_id,id)
);
CREATE TABLE bridge_seen (
  workspace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  received_at_ms INTEGER NOT NULL,
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,group_id) REFERENCES bridges(workspace_id,id)
);
CREATE TABLE bridge_invites (
  workspace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  code TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,group_id) REFERENCES bridges(workspace_id,id)
);
CREATE TABLE bridge_controls (
  workspace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('remove','leave','close','revoke-invite')),
  target TEXT,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','done')),
  PRIMARY KEY(workspace_id,id),
  FOREIGN KEY(workspace_id,group_id) REFERENCES bridges(workspace_id,id)
);
CREATE TABLE qoopia_agent_settings (
  owner_id TEXT PRIMARY KEY REFERENCES agents(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  active_conversation_id TEXT REFERENCES qoopia_agent_conversations(id),
  channel TEXT NOT NULL DEFAULT 'dashboard' CHECK(channel IN ('dashboard','telegram')),
  telegram_username TEXT,
  telegram_user_id TEXT,
  telegram_chat_id TEXT,
  telegram_offset INTEGER NOT NULL DEFAULT 0,
  telegram_verified INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
, provider TEXT NOT NULL DEFAULT 'codex' CHECK(provider IN ('codex','claude_code')));
CREATE TABLE qoopia_agent_conversations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES qoopia_agent_settings(owner_id),
  title TEXT NOT NULL,
  native_thread_id TEXT,
  created_at TEXT NOT NULL
, provider TEXT NOT NULL DEFAULT 'codex' CHECK(provider IN ('codex','claude_code')));
CREATE TABLE qoopia_agent_runs (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES qoopia_agent_conversations(id),
  request_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK(state IN ('starting','running','approval','completed','interrupted','failed')),
  native_turn_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(conversation_id, request_id)
);
CREATE TABLE qoopia_agent_telegram_delivery (
  run_id TEXT PRIMARY KEY REFERENCES qoopia_agent_runs(id),
  state TEXT NOT NULL CHECK(state IN ('pending','sending','sent','uncertain')),
  message_id INTEGER
, generation TEXT);
CREATE TABLE qoopia_telegram_channels (
  owner_id TEXT PRIMARY KEY REFERENCES qoopia_agent_settings(owner_id),
  generation TEXT NOT NULL,
  bot_id TEXT,
  pairing_code TEXT,
  pairing_expires INTEGER,
  candidate_id TEXT,
  candidate_chat TEXT,
  candidate_name TEXT,
  conversation_id TEXT REFERENCES qoopia_agent_conversations(id),
  paused INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  last_poll_at INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE qoopia_telegram_inbox (
  owner_id TEXT NOT NULL REFERENCES qoopia_agent_settings(owner_id),
  generation TEXT NOT NULL,
  update_id INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'codex' CHECK(provider IN ('codex','claude_code')),
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','starting','running','done','failed','cancelled')),
  run_id TEXT REFERENCES qoopia_agent_runs(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id,generation,update_id)
);
CREATE TABLE qoopia_telegram_outbox (
  id INTEGER PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES qoopia_agent_settings(owner_id),
  generation TEXT NOT NULL,
  delivery_key TEXT NOT NULL,
  body TEXT NOT NULL,
  run_id TEXT REFERENCES qoopia_agent_runs(id),
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','sent','uncertain','cancelled')),
  message_id INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE(owner_id,generation,delivery_key)
);
CREATE TABLE agent_memory_policy_log (
  id INTEGER PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  agent_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('auto','manual')),
  revision INTEGER NOT NULL,
  actor_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  FOREIGN KEY(agent_id,workspace_id) REFERENCES agents(id,workspace_id)
);
CREATE TABLE memory_save_decisions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  agent_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('note_create','note_update')),
  request_hash TEXT NOT NULL,
  decision TEXT NOT NULL CHECK(decision IN ('saved','declined')),
  note_id TEXT,
  decided_by TEXT NOT NULL,
  decided_at_ms INTEGER NOT NULL,
  CHECK((decision='saved') = (note_id IS NOT NULL)),
  FOREIGN KEY(agent_id,workspace_id) REFERENCES agents(id,workspace_id)
);
CREATE TABLE manual_period_messages (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  agent_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  seen_at_ms INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, agent_id, session_id, message_id),
  FOREIGN KEY (agent_id, workspace_id) REFERENCES agents(id, workspace_id)
) WITHOUT ROWID;
CREATE TABLE "client_connections" (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  owner_id TEXT NOT NULL REFERENCES agents(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  surface TEXT NOT NULL CHECK(length(surface)>0),
  access_mode TEXT NOT NULL CHECK(access_mode IN ('read','read_write')),
  request_key TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'awaiting_client' CHECK(state IN ('awaiting_client','verified','revoked')),
  challenge_hash TEXT NOT NULL,
  challenge_expires_at TEXT NOT NULL,
  oauth_client_id TEXT REFERENCES oauth_clients(id),
  verified_at TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  origin TEXT NOT NULL DEFAULT '',
  UNIQUE(owner_id, request_key),
  UNIQUE(agent_id)
);
CREATE TABLE agent_wake_claims (
  target_agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  holder TEXT NOT NULL,
  lease_until TEXT NOT NULL,
  rerun INTEGER NOT NULL DEFAULT 0 CHECK (rerun IN (0, 1))
) WITHOUT ROWID;
CREATE TABLE canons (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  scope TEXT NOT NULL CHECK (scope IN ('workspace', 'agent', 'project')),
  agent_id TEXT REFERENCES agents(id),
  project_id TEXT REFERENCES notes(id),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  mode TEXT NOT NULL CHECK (mode IN ('always', 'contextual')),
  triggers TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(triggers)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded', 'retired')),
  supersedes_id TEXT REFERENCES canons(id),
  superseded_by TEXT REFERENCES canons(id),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'rule_import', 'dreaming', 'dashboard')),
  source_note_id TEXT,
  created_by TEXT REFERENCES agents(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_applied_at TEXT,
  applied_count INTEGER NOT NULL DEFAULT 0,
  CHECK ((scope = 'agent') = (agent_id IS NOT NULL)),
  CHECK ((scope = 'project') = (project_id IS NOT NULL))
);
CREATE TABLE canon_embeddings (
  canon_id TEXT PRIMARY KEY REFERENCES canons(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  embedding BLOB NOT NULL,
  dim INTEGER NOT NULL,
  model TEXT NOT NULL,
  text_hash TEXT NOT NULL
);
CREATE TABLE canon_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  canon_id TEXT NOT NULL REFERENCES canons(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  session_id TEXT,
  surface TEXT NOT NULL CHECK (surface IN ('session_start', 'prompt', 'brief', 'wake', 'match')),
  reason TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
CREATE TABLE canon_proposals (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 proposed_by TEXT NOT NULL REFERENCES agents(id),
 request_key TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 reason TEXT NOT NULL,
 source_refs TEXT NOT NULL CHECK(json_valid(source_refs)),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
 canon_id TEXT REFERENCES canons(id),
 decided_by TEXT REFERENCES agents(id),
 created_at TEXT NOT NULL,
 decided_at TEXT,
 UNIQUE(workspace_id,proposed_by,request_key)
);
CREATE TABLE work_claims (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  project TEXT NOT NULL,
  topic TEXT NOT NULL,
  session_id TEXT,
  note TEXT,
  claimed_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  released_at_ms INTEGER,
  released_by TEXT
);
CREATE TABLE proposals (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 proposed_by TEXT NOT NULL REFERENCES agents(id),
 addressee TEXT NOT NULL,
 title TEXT NOT NULL,
 text TEXT NOT NULL,
 source_refs TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(source_refs)),
 run_id TEXT,
 request_key TEXT NOT NULL,
 source_note_id TEXT REFERENCES notes(id),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','done','dismissed')),
 decided_by TEXT REFERENCES agents(id),
 decided_at TEXT,
 decision_note TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(workspace_id,proposed_by,request_key)
);
CREATE TABLE embedding_epochs (
 workspace_id TEXT PRIMARY KEY,
 version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE embedding_note_versions (
 workspace_id TEXT NOT NULL,
 note_id TEXT NOT NULL,
 version INTEGER NOT NULL,
 PRIMARY KEY(workspace_id,note_id)
);
CREATE VIRTUAL TABLE notes_fts USING fts5(
  text,
  content='notes',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE session_messages_fts USING fts5(
  content,
  content='session_messages',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE activity_fts USING fts5(
  summary,
  content='activity',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE entity_pages_fts USING fts5(
  title,
  summary,
  slug,
  content='entity_pages',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE canons_fts USING fts5(
  text, triggers, content='canons', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2'
);
CREATE INDEX idx_agents_workspace ON agents(workspace_id);
CREATE INDEX idx_agents_api_key ON agents(api_key_hash) WHERE active = 1;
CREATE INDEX idx_notes_type ON notes(workspace_id, type) WHERE deleted_at IS NULL;
CREATE INDEX idx_notes_agent ON notes(agent_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_notes_created ON notes(workspace_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_notes_task_bound ON notes(task_bound_id) WHERE task_bound_id IS NOT NULL;
CREATE INDEX idx_sessions_active ON sessions(workspace_id, last_active DESC);
CREATE INDEX idx_sessions_task_bound ON sessions(task_bound_id) WHERE task_bound_id IS NOT NULL;
CREATE INDEX idx_session_messages_session ON session_messages(session_id, id);
CREATE INDEX idx_session_messages_workspace ON session_messages(workspace_id, created_at DESC);
CREATE INDEX idx_summaries_session ON summaries(session_id, msg_start_id);
CREATE INDEX idx_summaries_workspace ON summaries(workspace_id, created_at DESC);
CREATE INDEX idx_activity_workspace ON activity(workspace_id, created_at DESC);
CREATE INDEX idx_activity_entity ON activity(entity_type, entity_id);
CREATE INDEX idx_activity_project ON activity(project_id, created_at DESC) WHERE project_id IS NOT NULL;
CREATE INDEX idx_oauth_tokens_client ON oauth_tokens(client_id) WHERE revoked = 0;
CREATE INDEX idx_oauth_tokens_agent ON oauth_tokens(agent_id) WHERE revoked = 0;
CREATE INDEX idx_oauth_tokens_expires ON oauth_tokens(expires_at) WHERE revoked = 0;
CREATE INDEX idx_idempotency_expires ON idempotency_keys(expires_at);
CREATE UNIQUE INDEX idx_one_steward
  ON agents(workspace_id)
  WHERE type = 'steward' AND active = 1;
CREATE UNIQUE INDEX idx_agents_workspace_name_active
  ON agents(workspace_id, name) WHERE active = 1;
CREATE INDEX idx_claude_code_agents_agent ON claude_code_agents(agent_id);
CREATE INDEX idx_claude_code_agents_ws    ON claude_code_agents(workspace_id);
CREATE UNIQUE INDEX idx_session_messages_ingest_uuid
  ON session_messages(session_id, ingest_uuid)
  WHERE ingest_uuid IS NOT NULL;
CREATE INDEX idx_notes_visibility_owner
  ON notes(workspace_id, visibility, agent_id);
CREATE INDEX idx_activity_visibility_owner
  ON activity(workspace_id, visibility, agent_id);
CREATE INDEX idx_notes_embeddings_workspace
  ON notes_embeddings(workspace_id);
CREATE INDEX idx_notes_embeddings_model
  ON notes_embeddings(model);
CREATE INDEX consent_tickets_expires ON consent_tickets(expires_at);
CREATE INDEX consent_tickets_client ON consent_tickets(client_id);
CREATE INDEX idx_agent_comm_sessions_workspace_status
  ON agent_comm_sessions(workspace_id, status, updated_at DESC);
CREATE INDEX idx_agent_comm_messages_recipient
  ON agent_comm_messages(workspace_id, recipient_agent_id, created_at DESC);
CREATE INDEX idx_agent_comm_messages_session
  ON agent_comm_messages(session_id, created_at ASC);
CREATE INDEX idx_agent_wake_events_target_status
  ON agent_wake_events(workspace_id, target_agent_id, status, created_at DESC);
CREATE INDEX idx_wake_slo_probes_direction_started
  ON wake_slo_probes(direction, started_at DESC);
CREATE INDEX idx_wake_slo_probes_error_class
  ON wake_slo_probes(error_class)
  WHERE error_class IS NOT NULL;
CREATE INDEX idx_recall_log_created_at
  ON recall_log(created_at);
CREATE INDEX idx_recall_log_caller_agent_created
  ON recall_log(caller_agent, created_at DESC);
CREATE INDEX idx_notes_updated_at_ms
  ON notes(updated_at_ms);
CREATE INDEX idx_sync_conflict_queue_status_created
  ON sync_conflict_queue(status, created_at DESC);
CREATE INDEX idx_sync_conflict_queue_row
  ON sync_conflict_queue(table_name, row_id);
CREATE INDEX idx_sync_applied_hashes_table_row
  ON sync_applied_hashes(table_name, row_id);
CREATE INDEX idx_entity_pages_type_workspace
  ON entity_pages(type, workspace_id);
CREATE INDEX idx_entity_embeddings_workspace
  ON entity_embeddings(workspace_id);
CREATE INDEX idx_entity_embeddings_model
  ON entity_embeddings(model);
CREATE INDEX idx_entity_links_source
  ON entity_links(source_entity_id);
CREATE INDEX idx_entity_links_target
  ON entity_links(target_entity_id);
CREATE INDEX idx_files_owner ON files(workspace_id, owner_agent_id);
CREATE UNIQUE INDEX idx_agent_comm_sessions_idempotency
  ON agent_comm_sessions(workspace_id, created_by_agent_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX idx_agent_comm_messages_idempotency
  ON agent_comm_messages(workspace_id, sender_agent_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_agent_wake_events_due
  ON agent_wake_events(status, next_attempt_at, created_at)
  WHERE status IN ('queued', 'failed');
CREATE UNIQUE INDEX ux_notes_id_workspace
  ON notes(id, workspace_id);
CREATE INDEX idx_note_relations_source
  ON note_relations(workspace_id, source_note_id, relation_type);
CREATE INDEX idx_note_relations_target
  ON note_relations(workspace_id, target_note_id, relation_type);
CREATE INDEX idx_note_provenance_note
  ON note_provenance(workspace_id, note_id, created_at DESC);
CREATE INDEX idx_note_provenance_source
  ON note_provenance(workspace_id, source_kind, source_id);
CREATE INDEX idx_memory_lifecycle_recalled
  ON memory_lifecycle(workspace_id, last_recalled_at);
CREATE INDEX idx_memory_lifecycle_pinned
  ON memory_lifecycle(workspace_id, owner_pinned, last_confirmed_at DESC);
CREATE UNIQUE INDEX ux_sessions_id_workspace
  ON sessions(id, workspace_id);
CREATE INDEX idx_extraction_runs_session
  ON extraction_runs(workspace_id, session_id, created_at DESC);
CREATE INDEX idx_extraction_runs_status
  ON extraction_runs(workspace_id, status, updated_at DESC);
CREATE INDEX idx_extraction_candidates_run
  ON extraction_candidates(workspace_id, run_id, status, created_at);
CREATE INDEX idx_extraction_candidates_review
  ON extraction_candidates(workspace_id, status, updated_at DESC);
CREATE INDEX idx_recall_traces_caller
  ON recall_traces(workspace_id, caller_agent_id, created_at DESC);
CREATE INDEX idx_recall_traces_expiry
  ON recall_traces(expires_at);
CREATE INDEX idx_recall_feedback_note
  ON recall_feedback(workspace_id, note_id, created_at DESC);
CREATE INDEX idx_recall_feedback_trace
  ON recall_feedback(workspace_id, trace_id)
  WHERE trace_id IS NOT NULL;
CREATE UNIQUE INDEX ux_agent_comm_messages_id_workspace
  ON agent_comm_messages(id, workspace_id);
CREATE INDEX idx_ntp_ws ON note_temporal_provenance(workspace_id, backfill_class);
CREATE INDEX idx_notes_current_ws       ON notes(workspace_id, created_at_ms DESC) WHERE invalidated_at_ms IS NULL AND deleted_at IS NULL;
CREATE INDEX idx_notes_current_ws_type  ON notes(workspace_id, type, created_at_ms DESC) WHERE invalidated_at_ms IS NULL AND deleted_at IS NULL;
CREATE INDEX idx_notes_valid_ms         ON notes(workspace_id, valid_from_ms, valid_until_ms);
CREATE INDEX idx_notes_known_ms         ON notes(workspace_id, created_at_ms, invalidated_at_ms);
CREATE INDEX idx_notes_subject_valid    ON notes(workspace_id, subject_key, valid_from_ms) WHERE subject_key IS NOT NULL;
CREATE INDEX idx_notes_supersedes_id    ON notes(supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX idx_agent_comm_messages_delivered
  ON agent_comm_messages(workspace_id, recipient_agent_id, delivered_at, created_at DESC);
CREATE UNIQUE INDEX agents_workspace_identity ON agents(id,workspace_id);
CREATE UNIQUE INDEX entity_workspace_identity ON entity_pages(id,workspace_id);
CREATE UNIQUE INDEX skill_approval_revision ON skill_approvals(version_id,actor_id,kind,decision_revision);
CREATE INDEX idx_memory_event_outbox_due
  ON memory_event_outbox(state, next_attempt_at, created_at)
  WHERE state IN ('pending', 'failed', 'leased');
CREATE INDEX idx_memory_event_outbox_aggregate
  ON memory_event_outbox(workspace_id, aggregate_kind, aggregate_id, created_at);
CREATE INDEX bridge_outbox_pending ON bridge_outbox(state,attempted_at_ms);
CREATE INDEX qoopia_agent_runs_conversation ON qoopia_agent_runs(conversation_id, created_at);
CREATE UNIQUE INDEX qoopia_agent_telegram_bot ON qoopia_agent_settings(telegram_username COLLATE NOCASE) WHERE telegram_username IS NOT NULL;
CREATE INDEX qoopia_telegram_inbox_pending ON qoopia_telegram_inbox(owner_id,generation,state,update_id);
CREATE INDEX agent_memory_policy_log_agent ON agent_memory_policy_log(workspace_id,agent_id,id);
CREATE INDEX memory_save_decisions_material ON memory_save_decisions(workspace_id,agent_id,request_hash,decided_at_ms);
CREATE INDEX manual_period_messages_age ON manual_period_messages(seen_at_ms);
CREATE INDEX client_connections_workspace ON client_connections(workspace_id, owner_id);
CREATE INDEX idx_session_messages_agent
  ON session_messages(agent_id, workspace_id, created_at);
CREATE INDEX idx_agent_comm_messages_inbox
  ON agent_comm_messages(recipient_agent_id, created_at DESC, id DESC);
CREATE INDEX idx_agent_wake_events_message
  ON agent_wake_events(message_id);
CREATE INDEX idx_files_ws_created
  ON files(workspace_id, created_at DESC);
CREATE INDEX idx_files_ws_folder_created
  ON files(workspace_id, folder, created_at DESC);
CREATE INDEX idx_notes_project_fk ON notes(project_id);
CREATE INDEX idx_canons_active ON canons(workspace_id, status, scope, mode);
CREATE INDEX idx_canons_agent ON canons(agent_id, status) WHERE agent_id IS NOT NULL;
CREATE UNIQUE INDEX idx_canons_source_note ON canons(workspace_id, source_note_id) WHERE source_note_id IS NOT NULL;
CREATE INDEX idx_canon_embeddings_workspace ON canon_embeddings(workspace_id, model);
CREATE INDEX idx_canon_applications_canon ON canon_applications(canon_id, applied_at DESC);
CREATE INDEX idx_canon_applications_agent ON canon_applications(workspace_id, agent_id, applied_at DESC);
CREATE INDEX idx_canon_applications_age ON canon_applications(applied_at);
CREATE INDEX idx_canon_applications_session ON canon_applications(agent_id, session_id) WHERE session_id IS NOT NULL;
CREATE INDEX idx_qoopia_telegram_outbox_run
  ON qoopia_telegram_outbox(run_id, generation);
CREATE INDEX idx_qoopia_telegram_inbox_run
  ON qoopia_telegram_inbox(run_id);
CREATE INDEX idx_authority_events_subject
  ON authority_events(workspace_id, subject_id, kind);
CREATE INDEX idx_sessions_agent_active
  ON sessions(agent_id, last_active);
CREATE INDEX canon_proposals_pending ON canon_proposals(workspace_id,status,created_at);
CREATE UNIQUE INDEX notes_continuity_session ON notes(workspace_id,agent_id,session_id)
  WHERE source='qoopia-continuity' AND deleted_at IS NULL AND invalidated_at_ms IS NULL;
CREATE INDEX work_claims_open ON work_claims(workspace_id, project, expires_at_ms) WHERE released_at_ms IS NULL;
CREATE INDEX idx_session_messages_agent_ingest ON session_messages(workspace_id, agent_id, ingest_uuid)
  WHERE ingest_uuid IS NOT NULL;
CREATE INDEX proposals_inbox ON proposals(workspace_id,addressee,status,created_at);
CREATE INDEX proposals_status ON proposals(workspace_id,status,created_at);
CREATE UNIQUE INDEX proposals_source_note ON proposals(source_note_id) WHERE source_note_id IS NOT NULL;
CREATE INDEX embedding_note_versions_since ON embedding_note_versions(workspace_id,version);
CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, text) VALUES('delete', old.rowid, old.text);
END;
CREATE TRIGGER notes_au AFTER UPDATE OF text ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, text) VALUES('delete', old.rowid, old.text);
  INSERT INTO notes_fts(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER session_messages_ai AFTER INSERT ON session_messages BEGIN
  INSERT INTO session_messages_fts(rowid, content) VALUES (new.id, new.content);
END;
CREATE TRIGGER session_messages_ad AFTER DELETE ON session_messages BEGIN
  INSERT INTO session_messages_fts(session_messages_fts, rowid, content) VALUES('delete', old.id, old.content);
END;
CREATE TRIGGER activity_ai AFTER INSERT ON activity BEGIN
  INSERT INTO activity_fts(rowid, summary) VALUES (new.rowid, new.summary);
END;
CREATE TRIGGER activity_ad AFTER DELETE ON activity BEGIN
  INSERT INTO activity_fts(activity_fts, rowid, summary) VALUES('delete', old.rowid, old.summary);
END;
CREATE TRIGGER notes_embeddings_ad AFTER DELETE ON notes BEGIN
  DELETE FROM notes_embeddings WHERE note_id = old.id;
END;
CREATE TRIGGER entity_pages_ai AFTER INSERT ON entity_pages BEGIN
  INSERT INTO entity_pages_fts(rowid, title, summary, slug)
    VALUES (new.rowid, new.title, COALESCE(new.summary, ''), new.slug);
END;
CREATE TRIGGER entity_pages_ad AFTER DELETE ON entity_pages BEGIN
  INSERT INTO entity_pages_fts(entity_pages_fts, rowid, title, summary, slug)
    VALUES ('delete', old.rowid, old.title, COALESCE(old.summary, ''), old.slug);
END;
CREATE TRIGGER entity_pages_au AFTER UPDATE
  OF title, summary, slug ON entity_pages BEGIN
  INSERT INTO entity_pages_fts(entity_pages_fts, rowid, title, summary, slug)
    VALUES ('delete', old.rowid, old.title, COALESCE(old.summary, ''), old.slug);
  INSERT INTO entity_pages_fts(rowid, title, summary, slug)
    VALUES (new.rowid, new.title, COALESCE(new.summary, ''), new.slug);
END;
CREATE TRIGGER notes_updated_at_ms_after_insert
AFTER INSERT ON notes
WHEN NEW.updated_at_ms <= 0
BEGIN
  UPDATE notes
     SET updated_at_ms = CASE
       WHEN strftime('%s', NEW.updated_at) IS NOT NULL THEN
         CAST(strftime('%s', NEW.updated_at) AS INTEGER) * 1000
         + COALESCE(CAST(substr(strftime('%f', NEW.updated_at), 4, 3) AS INTEGER), 0)
       ELSE
         CAST(strftime('%s', 'now') AS INTEGER) * 1000
         + CAST(substr(strftime('%f', 'now'), 4, 3) AS INTEGER)
     END
   WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER notes_updated_at_ms_after_legacy_update
AFTER UPDATE OF workspace_id, agent_id, type, text, metadata, project_id,
                task_bound_id, session_id, source, tags, visibility, deleted_at
ON notes
WHEN NEW.updated_at_ms <= 0
BEGIN
  UPDATE notes
     SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
         updated_at_ms =
           CAST(strftime('%s', 'now') AS INTEGER) * 1000
           + CAST(substr(strftime('%f', 'now'), 4, 3) AS INTEGER)
   WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER ntp_ws_consistency_ins
BEFORE INSERT ON note_temporal_provenance
FOR EACH ROW
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM notes WHERE id = NEW.note_id)
BEGIN SELECT RAISE(ABORT, 'note_temporal_provenance.workspace_id mismatch vs notes'); END;
CREATE TRIGGER ntp_ws_consistency_upd
BEFORE UPDATE OF workspace_id, note_id ON note_temporal_provenance
FOR EACH ROW
WHEN NEW.workspace_id IS NOT (SELECT workspace_id FROM notes WHERE id = NEW.note_id)
BEGIN SELECT RAISE(ABORT, 'note_temporal_provenance.workspace_id mismatch vs notes'); END;
CREATE TRIGGER authority_epoch_on_policy_change AFTER UPDATE ON agents
WHEN NEW.policy_epoch=OLD.policy_epoch AND
 (NEW.active!=OLD.active OR NEW.type!=OLD.type OR NEW.tool_profile!=OLD.tool_profile
  OR NEW.authority_profile!=OLD.authority_profile OR NEW.principal_kind!=OLD.principal_kind OR NEW.api_key_hash!=OLD.api_key_hash
  OR NEW.legacy_skill_access!=OLD.legacy_skill_access)
BEGIN UPDATE agents SET policy_epoch=policy_epoch+1 WHERE id=NEW.id; END;
CREATE TRIGGER workspace_owner_human BEFORE INSERT ON workspace_owners
WHEN NOT EXISTS(SELECT 1 FROM agents WHERE id=NEW.actor_id AND workspace_id=NEW.workspace_id
 AND principal_kind='human' AND active=1)
BEGIN SELECT RAISE(ABORT,'owner association requires an active human principal'); END;
CREATE TRIGGER authority_events_no_update BEFORE UPDATE ON authority_events
BEGIN SELECT RAISE(ABORT,'authority events are append-only'); END;
CREATE TRIGGER authority_events_no_delete BEFORE DELETE ON authority_events
BEGIN SELECT RAISE(ABORT,'authority events are append-only'); END;
CREATE TRIGGER authority_commands_no_update BEFORE UPDATE ON authority_commands
BEGIN SELECT RAISE(ABORT,'command receipts are immutable'); END;
CREATE TRIGGER authority_commands_no_delete BEFORE DELETE ON authority_commands
BEGIN SELECT RAISE(ABORT,'command receipts are immutable'); END;
CREATE TRIGGER skill_revision_no_update BEFORE UPDATE ON skill_draft_revisions
BEGIN SELECT RAISE(ABORT,'skill revisions are immutable'); END;
CREATE TRIGGER skill_revision_no_delete BEFORE DELETE ON skill_draft_revisions
BEGIN SELECT RAISE(ABORT,'skill revisions are immutable'); END;
CREATE TRIGGER skill_head_consistency BEFORE UPDATE ON skill_drafts
WHEN NEW.skill_id!=OLD.skill_id OR NEW.workspace_id!=OLD.workspace_id OR NEW.actor_id!=OLD.actor_id
 OR NEW.origin_instance_id!=OLD.origin_instance_id OR NEW.created_at_ms!=OLD.created_at_ms
 OR NEW.revision<=OLD.revision OR NOT EXISTS(SELECT 1 FROM skill_draft_revisions
   WHERE id=NEW.head_revision_id AND draft_id=NEW.id AND workspace_id=NEW.workspace_id AND revision_no=NEW.revision)
BEGIN SELECT RAISE(ABORT,'skill head must advance to its own immutable revision'); END;
CREATE TRIGGER skill_identity_no_retype BEFORE UPDATE OF type ON entity_pages
WHEN OLD.type='skill' AND NEW.type!='skill'
BEGIN SELECT RAISE(ABORT,'skill identity cannot be retyped'); END;
CREATE TRIGGER skill_version_frozen BEFORE UPDATE ON skill_versions
WHEN OLD.status!='candidate' OR NEW.status!='sealed'
 OR NEW.id!=OLD.id OR NEW.workspace_id!=OLD.workspace_id OR NEW.actor_id!=OLD.actor_id
 OR NEW.origin_instance_id!=OLD.origin_instance_id OR NEW.schema_version!=OLD.schema_version
 OR NEW.created_at_ms!=OLD.created_at_ms OR NEW.skill_id!=OLD.skill_id OR NEW.version_label!=OLD.version_label
 OR NEW.candidate_digest!=OLD.candidate_digest OR NEW.content_digest!=OLD.content_digest
 OR NEW.original_format!=OLD.original_format OR NEW.manifest_schema!=OLD.manifest_schema
 OR NEW.source_revision_id IS NOT OLD.source_revision_id OR NEW.lineage_refs!=OLD.lineage_refs
 OR NEW.license!=OLD.license OR NEW.descriptor_json!=OLD.descriptor_json OR NEW.members_json!=OLD.members_json
 OR NEW.package_digest IS NULL OR NEW.package_bytes IS NULL OR NEW.sealed_at_ms IS NULL
BEGIN SELECT RAISE(ABORT,'version payload is frozen; only candidate sealing is allowed'); END;
CREATE TRIGGER skill_version_no_delete BEFORE DELETE ON skill_versions
BEGIN SELECT RAISE(ABORT,'skill versions are immutable'); END;
CREATE TRIGGER skill_approval_no_update BEFORE UPDATE ON skill_approvals
BEGIN SELECT RAISE(ABORT,'approvals are immutable'); END;
CREATE TRIGGER skill_approval_no_delete BEFORE DELETE ON skill_approvals
BEGIN SELECT RAISE(ABORT,'approvals are immutable'); END;
CREATE TRIGGER migration_origin_no_update BEFORE UPDATE ON migration_origins
BEGIN SELECT RAISE(ABORT,'original migration rows are immutable'); END;
CREATE TRIGGER migration_origin_no_delete BEFORE DELETE ON migration_origins
BEGIN SELECT RAISE(ABORT,'original migration rows are immutable'); END;
CREATE TRIGGER skill_captures_no_update BEFORE UPDATE ON skill_captures
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_captures_no_delete BEFORE DELETE ON skill_captures
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_assignment_revisions_no_update BEFORE UPDATE ON skill_assignment_revisions
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_assignment_revisions_no_delete BEFORE DELETE ON skill_assignment_revisions
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_lifecycle_events_no_update BEFORE UPDATE ON skill_lifecycle_events
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_lifecycle_events_no_delete BEFORE DELETE ON skill_lifecycle_events
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER session_loadouts_no_update BEFORE UPDATE ON session_loadouts
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER session_loadouts_no_delete BEFORE DELETE ON session_loadouts
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER session_loadout_entries_no_update BEFORE UPDATE ON session_loadout_entries
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER session_loadout_entries_no_delete BEFORE DELETE ON session_loadout_entries
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_runs_no_update BEFORE UPDATE ON skill_runs
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_runs_no_delete BEFORE DELETE ON skill_runs
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER runtime_observations_no_update BEFORE UPDATE ON runtime_observations
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER runtime_observations_no_delete BEFORE DELETE ON runtime_observations
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_outcomes_no_update BEFORE UPDATE ON skill_outcomes
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_outcomes_no_delete BEFORE DELETE ON skill_outcomes
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_ratings_no_update BEFORE UPDATE ON skill_ratings
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_ratings_no_delete BEFORE DELETE ON skill_ratings
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_import_resolutions_no_update BEFORE UPDATE ON skill_import_resolutions
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_import_resolutions_no_delete BEFORE DELETE ON skill_import_resolutions
BEGIN SELECT RAISE(ABORT,'P2 history is immutable'); END;
CREATE TRIGGER skill_assignments_identity_revision BEFORE UPDATE ON skill_assignments
WHEN NEW.id!=OLD.id OR NEW.workspace_id!=OLD.workspace_id OR NEW.actor_id!=OLD.actor_id
 OR NEW.origin_instance_id!=OLD.origin_instance_id OR NEW.created_at_ms!=OLD.created_at_ms
 OR NEW.runtime_id!=OLD.runtime_id OR NEW.target_agent_id!=OLD.target_agent_id
 OR NEW.target_scope!=OLD.target_scope OR NEW.slot!=OLD.slot
 OR NEW.revision!=OLD.revision+1 OR NEW.epoch!=OLD.epoch+1 OR NEW.updated_at_ms<OLD.updated_at_ms
BEGIN SELECT RAISE(ABORT,'assignment identity is immutable; revision and fencing epoch must advance together'); END;
CREATE TRIGGER skill_assignments_no_delete BEFORE DELETE ON skill_assignments
BEGIN SELECT RAISE(ABORT,'assignment history requires a revocation, not deletion'); END;
CREATE TRIGGER canons_ai AFTER INSERT ON canons BEGIN
  INSERT INTO canons_fts(rowid, text, triggers) VALUES (new.rowid, new.text, new.triggers);
END;
CREATE TRIGGER canons_ad AFTER DELETE ON canons BEGIN
  INSERT INTO canons_fts(canons_fts, rowid, text, triggers) VALUES ('delete', old.rowid, old.text, old.triggers);
END;
CREATE TRIGGER canons_au AFTER UPDATE OF text, triggers ON canons BEGIN
  INSERT INTO canons_fts(canons_fts, rowid, text, triggers) VALUES ('delete', old.rowid, old.text, old.triggers);
  INSERT INTO canons_fts(rowid, text, triggers) VALUES (new.rowid, new.text, new.triggers);
END;
CREATE TRIGGER agent_key_issued_insert AFTER INSERT ON agents
WHEN NEW.api_key_issued_at IS NULL
BEGIN
  UPDATE agents SET api_key_issued_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id;
END;
CREATE TRIGGER agent_key_issued_rotate AFTER UPDATE OF api_key_hash ON agents
WHEN NEW.api_key_hash != OLD.api_key_hash
BEGIN
  UPDATE agents SET api_key_issued_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id;
END;
CREATE TRIGGER embedding_epoch_embedding_insert AFTER INSERT ON notes_embeddings BEGIN
 INSERT INTO embedding_epochs(workspace_id,version) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) VALUES(NEW.workspace_id,NEW.note_id,(SELECT version FROM embedding_epochs WHERE workspace_id=NEW.workspace_id)) ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
END;
CREATE TRIGGER embedding_epoch_embedding_update AFTER UPDATE ON notes_embeddings BEGIN
 INSERT INTO embedding_epochs(workspace_id,version) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) VALUES(OLD.workspace_id,OLD.note_id,(SELECT version FROM embedding_epochs WHERE workspace_id=OLD.workspace_id)) ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
 INSERT INTO embedding_epochs(workspace_id,version) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) VALUES(NEW.workspace_id,NEW.note_id,(SELECT version FROM embedding_epochs WHERE workspace_id=NEW.workspace_id)) ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
END;
CREATE TRIGGER embedding_epoch_embedding_delete AFTER DELETE ON notes_embeddings BEGIN
 INSERT INTO embedding_epochs(workspace_id,version) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) VALUES(OLD.workspace_id,OLD.note_id,(SELECT version FROM embedding_epochs WHERE workspace_id=OLD.workspace_id)) ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
END;
CREATE TRIGGER embedding_epoch_chunk_insert AFTER INSERT ON note_embedding_chunks BEGIN
 INSERT INTO embedding_epochs(workspace_id,version) SELECT workspace_id,1 FROM notes WHERE id=NEW.note_id ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) SELECT n.workspace_id,n.id,x.version FROM notes n JOIN embedding_epochs x ON x.workspace_id=n.workspace_id WHERE n.id=NEW.note_id ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
END;
CREATE TRIGGER embedding_epoch_chunk_update AFTER UPDATE ON note_embedding_chunks BEGIN
 INSERT INTO embedding_epochs(workspace_id,version) SELECT workspace_id,1 FROM notes WHERE id=OLD.note_id ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) SELECT n.workspace_id,n.id,x.version FROM notes n JOIN embedding_epochs x ON x.workspace_id=n.workspace_id WHERE n.id=OLD.note_id ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
 INSERT INTO embedding_epochs(workspace_id,version) SELECT workspace_id,1 FROM notes WHERE id=NEW.note_id ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) SELECT n.workspace_id,n.id,x.version FROM notes n JOIN embedding_epochs x ON x.workspace_id=n.workspace_id WHERE n.id=NEW.note_id ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
END;
CREATE TRIGGER embedding_epoch_chunk_delete AFTER DELETE ON note_embedding_chunks BEGIN
 INSERT INTO embedding_epochs(workspace_id,version) SELECT workspace_id,1 FROM notes WHERE id=OLD.note_id ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) SELECT n.workspace_id,n.id,x.version FROM notes n JOIN embedding_epochs x ON x.workspace_id=n.workspace_id WHERE n.id=OLD.note_id ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
END;
CREATE TRIGGER embedding_epoch_note_update AFTER UPDATE OF text,deleted_at,workspace_id ON notes
WHEN OLD.text IS NOT NEW.text OR OLD.deleted_at IS NOT NEW.deleted_at OR OLD.workspace_id IS NOT NEW.workspace_id BEGIN
 INSERT INTO embedding_epochs(workspace_id,version) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) VALUES(OLD.workspace_id,OLD.id,(SELECT version FROM embedding_epochs WHERE workspace_id=OLD.workspace_id)) ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
 INSERT INTO embedding_epochs(workspace_id,version) VALUES(NEW.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) VALUES(NEW.workspace_id,NEW.id,(SELECT version FROM embedding_epochs WHERE workspace_id=NEW.workspace_id)) ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
END;
CREATE TRIGGER embedding_epoch_note_delete AFTER DELETE ON notes BEGIN
 INSERT INTO embedding_epochs(workspace_id,version) VALUES(OLD.workspace_id,1) ON CONFLICT(workspace_id) DO UPDATE SET version=version+1;
 INSERT INTO embedding_note_versions(workspace_id,note_id,version) VALUES(OLD.workspace_id,OLD.id,(SELECT version FROM embedding_epochs WHERE workspace_id=OLD.workspace_id)) ON CONFLICT(workspace_id,note_id) DO UPDATE SET version=excluded.version;
END;
