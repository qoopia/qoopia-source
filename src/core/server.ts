/** `qoopia serve`: one process, one file. Three background loops and nothing else: wakes that come due
 * and bounces, the daily clean-up, the indexing queue (plan §14: ≤ 3). */
import fs from 'node:fs';
import path from 'node:path';
import {config, dbFile} from './config.ts';
import {openDb, type DB} from './db.ts';
import {handler} from './http.ts';
import {indexStep, loadIndex, stopEmbedder} from './embed.ts';
import {bounce} from './mail.ts';
import {stopSandboxes} from './sandbox.ts';
import {TURN} from './turns.ts';
import {VERSION} from './version.ts';

/** Deletes what has outlived its term: turns after 30 days, soft-deleted notes after 30, spent tokens, old call rows. */
export function cleanup(db: DB) {
  const now = Date.now(), d = 86400e3;
  return {
    turns: db.run('DELETE FROM turn WHERE at < ?', [now - TURN.days * d]).changes,
    notes: db.run('DELETE FROM note WHERE deleted IS NOT NULL AND deleted < ?', [now - 30 * d]).changes,
    tokens: db.run('DELETE FROM oauth_token WHERE expires < ?', [now - 7 * d]).changes,
    clients: db.run('DELETE FROM oauth_client WHERE approved IS NULL AND created < ?', [now - 7 * d]).changes,
    calls: db.run('DELETE FROM call WHERE at < ?', [now - 400 * d]).changes,
  };
}
export function serve() {
  const db = openDb(dbFile(), {create: true});
  loadIndex(db);
  const servers = [Bun.serve({hostname: config.host, port: config.port, fetch: handler(db, 'private'), idleTimeout: 60})];
  if (config.publicPort) servers.push(Bun.serve({hostname: config.host, port: config.publicPort, fetch: handler(db, 'public'), idleTimeout: 60}));
  fs.rmSync(config.socket, {force: true});
  servers.push(Bun.serve({unix: config.socket, fetch: handler(db, 'socket')}));
  fs.chmodSync(config.socket, 0o600);
  let day = '';
  const loops = [
    setInterval(() => { try { bounce(db); } catch (e) { console.error('bounce', e); } }, 30_000),
    setInterval(() => { const today = new Date().toISOString().slice(0, 10); if (today !== day) { day = today; console.log('cleanup', JSON.stringify(cleanup(db))); } }, 3600_000),
    setInterval(() => { indexStep(db).catch(e => console.error('index', e)); }, 3_000),
  ];
  console.log(`qoopia ${VERSION} on ${config.host}:${config.port}${config.publicPort ? ` and :${config.publicPort} (public)` : ''}, file ${path.resolve(dbFile())}`);
  const stop = () => {
    for (const l of loops) clearInterval(l);
    for (const s of servers) s.stop(true);
    stopSandboxes(); stopEmbedder();
    try { db.run('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); } catch { /* closing anyway */ }
    fs.rmSync(config.socket, {force: true});
    process.exit(0);
  };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  return {db, servers, stop};
}
