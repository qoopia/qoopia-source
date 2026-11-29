/** The built-in embedder (multilingual-e5-small, the 5.0.26 recipe: query/passage prefixes, masked mean
 * pooling, L2 norm) and the in-memory vector index: exact scan over ≈ 21 000 chunks, no ANN (plan §7). */
import fs from 'node:fs';
import type {DB} from './db.ts';
import {config} from './config.ts';

const DIM = 384, IDLE = 300_000;
let worker: Worker | undefined, seq = 0, failures = 0, idle: Timer | undefined;
const waiting = new Map<number, {resolve: (r: {vector: Float32Array; end: number}) => void; reject: (e: Error) => void; timer: Timer}>();
export const embedderPresent = () => fs.existsSync(config.models + '/multilingual-e5-small/model.onnx');

function stop(reason: string) {
  worker?.terminate();
  worker = undefined;
  for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error(reason)); }
  waiting.clear();
}
function spawn() {
  const url = import.meta.url.startsWith('file:///$bunfs/') ? './core/embed-worker.ts' : new URL('./embed-worker.ts', import.meta.url);
  const w = new Worker(url);
  w.onmessage = ({data}: MessageEvent<{id: number; vector?: Float32Array; end?: number; error?: string}>) => {
    const p = waiting.get(data.id);
    if (!p) return;
    waiting.delete(data.id); clearTimeout(p.timer);
    if (!waiting.size) {
      w.unref();
      // Loaded, the model holds ≈ 700 MB; at rest the server holds none of it (budget: ≤ 500 MB idle).
      idle = setTimeout(() => { if (worker === w && !waiting.size) stop('idle'); }, IDLE);
      idle.unref();
    }
    if (data.vector) { failures = 0; p.resolve({vector: data.vector, end: data.end!}); } else p.reject(new Error(data.error));
  };
  w.onerror = e => { if (worker === w) stop('embedding worker failed: ' + e.message); };
  return w;
}
function run(prefix: string, text: string) {
  clearTimeout(idle);
  const id = ++seq, w = (worker ??= spawn());
  return new Promise<{vector: Float32Array; end: number}>((resolve, reject) => {
    waiting.set(id, {resolve, reject, timer: setTimeout(() => { if (worker === w) stop('embedding timed out'); }, 60_000)});
    w.ref(); w.postMessage({id, root: config.models, prefix, text});
  });
}
export function stopEmbedder() { stop('server stopping'); }
/** Unavailable after three failures in a row, until a later success: search then says `degraded`. */
export const embedderOk = () => embedderPresent() && failures < 3;

let chain = Promise.resolve();
/** Chunks of `text` with their vectors. A passage repeats the heading line after the first chunk; chunks
 * overlap by 120 characters. One inference at a time, so an interactive query waits for one chunk at most. */
export async function embed(text: string, query = false) {
  const chunks: {start: number; end: number; vector: Float32Array}[] = [];
  const heading = query ? '' : text.split('\n', 1)[0]!.slice(0, 120);
  for (let start = 0; start < text.length;) {
    const prefix = query ? 'query: ' : 'passage: ' + (start > 0 ? heading + '\n' : '');
    const prev = chain;
    let unlock!: () => void;
    chain = new Promise(r => (unlock = r));
    await prev;
    let r: {vector: Float32Array; end: number};
    try { r = await run(prefix, text.slice(start, start + (query ? 8192 : 1800))); }
    catch (e) { failures++; throw e; }
    finally { unlock(); }
    if (r.vector.length !== DIM) throw new Error('model output shape changed');
    const norm = Math.sqrt(r.vector.reduce((s, x) => s + x * x, 0));
    chunks.push({start, end: start + r.end, vector: r.vector.map(x => x / norm)});
    if (query || start + r.end >= text.length) break;
    start = Math.max(start + 1, start + r.end - 120);
  }
  return chunks;
}

/** Note number → vectors of its chunks, for the current hash only. */
export const index = new Map<number, Float32Array[]>();
export function loadIndex(db: DB) {
  index.clear();
  const rows = db.query('SELECT vec.n, vec.v FROM vec JOIN note ON note.n = vec.n AND note.hash = vec.hash WHERE note.deleted IS NULL ORDER BY vec.n, vec.chunk').all() as {n: number; v: Uint8Array}[];
  for (const r of rows) {
    const v = new Float32Array(r.v.buffer.slice(r.v.byteOffset, r.v.byteOffset + r.v.byteLength));
    const list = index.get(r.n);
    if (list) list.push(v); else index.set(r.n, [v]);
  }
}
/** Best cosine per note (vectors are unit length, so a dot product). */
export function nearest(q: Float32Array, keep: (n: number) => boolean) {
  const best: {n: number; sim: number}[] = [];
  for (const [n, list] of index) {
    if (!keep(n)) continue;
    let top = -1;
    for (const v of list) { let s = 0; for (let i = 0; i < DIM; i++) s += q[i]! * v[i]!; if (s > top) top = s; }
    best.push({n, sim: top});
  }
  return best.sort((a, b) => b.sim - a.sim);
}
const queries = new Map<string, Float32Array>();
export async function queryVector(text: string) {
  let v = queries.get(text);
  if (!v) {
    v = (await embed(text, true))[0]!.vector;
    queries.set(text, v);
    if (queries.size > 100) queries.delete(queries.keys().next().value!);
  }
  return v;
}

const skipped = new Set<string>();
let busy = false;
/** One step of the indexing queue: up to 8 notes whose vectors are missing or older than their text. */
export async function indexStep(db: DB) {
  if (busy || !embedderOk()) return 0;
  busy = true;
  try {
    const rows = (db.query(`SELECT n, body, hash FROM note WHERE deleted IS NULL AND json_extract(meta, '$.status') IS NOT 'archived'
      AND NOT EXISTS (SELECT 1 FROM vec WHERE vec.n = note.n AND vec.hash = note.hash) ORDER BY n DESC LIMIT 64`).all() as {n: number; body: string; hash: Uint8Array}[])
      .filter(r => !skipped.has(r.n + ':' + Buffer.from(r.hash).toString('hex'))).slice(0, 8);
    for (const r of rows) {
      let chunks;
      try { chunks = await embed(r.body); } catch { skipped.add(r.n + ':' + Buffer.from(r.hash).toString('hex')); continue; }
      const now = db.query('SELECT hash FROM note WHERE n = ? AND deleted IS NULL').get(r.n) as {hash: Uint8Array} | null;
      if (!now || !Buffer.from(now.hash).equals(Buffer.from(r.hash))) continue;
      db.transaction(() => {
        db.run('DELETE FROM vec WHERE n = ?', [r.n]);
        const put = db.query('INSERT INTO vec(n, chunk, hash, off, len, v) VALUES (?,?,?,?,?,?)');
        chunks.forEach((c, i) => put.run(r.n, i, r.hash, c.start, c.end - c.start, new Uint8Array(c.vector.buffer)));
      })();
      index.set(r.n, chunks.map(c => c.vector));
    }
    return rows.length;
  } finally { busy = false; }
}
