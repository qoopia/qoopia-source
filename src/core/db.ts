/** One SQLite file, one connection, ten tables and one index (plan §5). The connection holds the file
 * exclusively: a second server on the same file fails at start instead of writing beside the first. */
import {Database} from 'bun:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {fail} from './errors.ts';

/** Schema of 6.0: a number above every 5.0 schema (56, 57), so ordering checks of the release monitor hold. */
export const SCHEMA = '601';
const DDL = `
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE agent (
  n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, ws TEXT NOT NULL DEFAULT 'main',
  role TEXT NOT NULL CHECK (role IN ('owner','operator','runtime','agent')),
  steward INTEGER NOT NULL DEFAULT 0, review INTEGER NOT NULL DEFAULT 0, runtime INTEGER REFERENCES agent(n),
  key_hash TEXT UNIQUE, prev_hash TEXT, prev_until INTEGER,
  created INTEGER NOT NULL, seen INTEGER, waited INTEGER, briefed INTEGER, disabled INTEGER) STRICT;
CREATE UNIQUE INDEX agent_name ON agent(ws, name) WHERE disabled IS NULL;
CREATE TABLE note (
  n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  author INTEGER NOT NULL REFERENCES agent(n), editor INTEGER NOT NULL REFERENCES agent(n), key TEXT,
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note','rule','checkpoint')), body TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]', meta TEXT NOT NULL DEFAULT '{}', private INTEGER NOT NULL DEFAULT 0,
  hash BLOB NOT NULL, vh BLOB NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, created INTEGER NOT NULL, deleted INTEGER) STRICT;
CREATE UNIQUE INDEX note_key ON note(author, key) WHERE key IS NOT NULL AND deleted IS NULL;
CREATE INDEX note_dup ON note(author, hash);
CREATE INDEX note_kind ON note(kind, at);
CREATE INDEX note_seq ON note(seq);
CREATE TABLE note_old (
  n INTEGER NOT NULL REFERENCES note(n) ON DELETE CASCADE, seq INTEGER NOT NULL, old_id TEXT UNIQUE,
  kind TEXT NOT NULL, body TEXT NOT NULL, tags TEXT NOT NULL, meta TEXT NOT NULL,
  hash BLOB NOT NULL, vh BLOB NOT NULL, editor INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (n, seq)) STRICT, WITHOUT ROWID;
CREATE VIRTUAL TABLE note_fts USING fts5(body, content = 'note', content_rowid = 'n', tokenize = 'unicode61 remove_diacritics 2');
INSERT INTO note_fts(note_fts, rank) VALUES ('secure-delete', 1);
CREATE TRIGGER note_ai AFTER INSERT ON note BEGIN INSERT INTO note_fts(rowid, body) VALUES (new.n, new.body); END;
CREATE TRIGGER note_ad AFTER DELETE ON note BEGIN INSERT INTO note_fts(note_fts, rowid, body) VALUES ('delete', old.n, old.body); END;
CREATE TRIGGER note_au AFTER UPDATE OF body ON note BEGIN
  INSERT INTO note_fts(note_fts, rowid, body) VALUES ('delete', old.n, old.body); INSERT INTO note_fts(rowid, body) VALUES (new.n, new.body); END;
CREATE TABLE vec (
  n INTEGER NOT NULL REFERENCES note(n) ON DELETE CASCADE, chunk INTEGER NOT NULL,
  hash BLOB NOT NULL, off INTEGER NOT NULL, len INTEGER NOT NULL, v BLOB NOT NULL, PRIMARY KEY (n, chunk)) STRICT;
CREATE TABLE mail (
  n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, thread TEXT NOT NULL, re TEXT,
  sender INTEGER NOT NULL REFERENCES agent(n), rcpt INTEGER NOT NULL REFERENCES agent(n), body TEXT NOT NULL, key TEXT,
  dedupe BLOB NOT NULL, at INTEGER NOT NULL, read_at INTEGER,
  wake_tries INTEGER NOT NULL DEFAULT 0, wake_next INTEGER, bounced INTEGER) STRICT;
CREATE UNIQUE INDEX mail_key ON mail(sender, key) WHERE key IS NOT NULL;
CREATE INDEX mail_unread ON mail(rcpt, n) WHERE read_at IS NULL;
CREATE INDEX mail_thread ON mail(thread, n);
CREATE INDEX mail_dedupe ON mail(dedupe, at);
CREATE TABLE turn (
  n INTEGER PRIMARY KEY AUTOINCREMENT, agent INTEGER NOT NULL REFERENCES agent(n),
  session TEXT NOT NULL, uid TEXT NOT NULL, project TEXT,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')), body TEXT NOT NULL, hash BLOB NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE UNIQUE INDEX turn_uid ON turn(agent, session, uid);
CREATE INDEX turn_at ON turn(at);
CREATE TABLE call (
  n INTEGER PRIMARY KEY, at INTEGER NOT NULL, agent INTEGER, key_id TEXT,
  via TEXT NOT NULL, auth TEXT NOT NULL, run INTEGER, op TEXT NOT NULL, alias TEXT, args TEXT, fixed TEXT,
  ok INTEGER NOT NULL, err TEXT, ms INTEGER NOT NULL, chars_out INTEGER NOT NULL DEFAULT 0, k INTEGER, ids TEXT, flags TEXT) STRICT;
CREATE INDEX call_at ON call(at);
CREATE TABLE oauth_token (
  hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('code','access','refresh')),
  agent INTEGER NOT NULL REFERENCES agent(n), client TEXT NOT NULL, scope TEXT NOT NULL, family TEXT,
  challenge TEXT, redirect_uri TEXT, expires INTEGER NOT NULL, revoked INTEGER) STRICT, WITHOUT ROWID;
CREATE TABLE oauth_client (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL,
  approved INTEGER, created INTEGER NOT NULL) STRICT, WITHOUT ROWID;
`;

export type DB = Database;
/** Opens (and on first use creates) a memory file. `exclusive` is the server's mode; tools that only
 * build or check a file in their own process may share nothing either, so it is the default. */
export function openDb(file: string, opts: {create?: boolean; readonly?: boolean} = {}): DB {
  const mem = file === ':memory:', fresh = mem || !fs.existsSync(file);
  if (fresh && !opts.create) fail('NOT_FOUND', `no memory file at ${file}`);
  if (fresh && !mem) fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700});
  const db = new Database(file, opts.readonly ? {readonly: true} : {create: true, readwrite: true, strict: true});
  if (!opts.readonly) {
    db.run('PRAGMA journal_mode = WAL');
    db.run('PRAGMA synchronous = FULL');
    db.run('PRAGMA locking_mode = EXCLUSIVE');
  }
  db.run('PRAGMA foreign_keys = ON');
  db.run('PRAGMA secure_delete = ON');
  db.run('PRAGMA busy_timeout = 2000');
  if (fresh) {
    if (!mem) fs.chmodSync(file, 0o600);
    db.transaction(() => {
      db.run(DDL);
      const put = db.query('INSERT INTO meta(k, v) VALUES (?, ?)');
      for (const [k, v] of [['schema', SCHEMA], ['hash_contract', '1'], ['seq', '0'], ['instance', crypto.randomUUID()], ['created', String(Date.now())]]) put.run(k, v);
    })();
  }
  const schema = (db.query("SELECT v FROM meta WHERE k = 'schema'").get() as {v: string} | null)?.v;
  if (schema !== SCHEMA) fail('INVALID_INPUT', `${file} has schema ${schema ?? 'unknown'}, this build needs ${SCHEMA}`);
  // The exclusive lock is taken by the first write; take it now so a second server stops here.
  if (!opts.readonly) db.run("UPDATE meta SET v = v WHERE k = 'schema'");
  return db;
}
export const metaGet = (db: DB, k: string) => (db.query('SELECT v FROM meta WHERE k = ?').get(k) as {v: string} | null)?.v;
export const metaSet = (db: DB, k: string, v: string) => db.run('INSERT INTO meta(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', [k, v]);
/** The shared change counter: the order of note changes and mail, and the cursor of subscribers. */
export const nextSeq = (db: DB) => Number((db.query("UPDATE meta SET v = CAST(v AS INTEGER) + 1 WHERE k = 'seq' RETURNING v").get() as {v: string}).v);
