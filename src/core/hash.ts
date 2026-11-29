/** The hash contract v1, byte for byte (plan §5). Stored bytes are hashed, never the input: no Unicode
 * normalisation and no general JSON canonicaliser, because tags and meta are serialised here, one way. */
import {createHash} from 'node:crypto';
import {fail} from './errors.ts';

export const sha256 = (s: string | Uint8Array) => createHash('sha256').update(s).digest();
export const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
/** Tags: strings, sorted, no repeats. */
export function tagsJson(tags: unknown): string {
  if (tags == null) return '[]';
  if (!Array.isArray(tags) || tags.some(t => typeof t !== 'string')) fail('INVALID_INPUT', 'tags must be a list of strings', {tool: 'remember', arguments: {tags: ['example']}});
  return JSON.stringify([...new Set((tags as string[]).map(t => t.trim()).filter(Boolean))].sort());
}
/** Meta: an object; top-level keys sorted, values as given. */
export function metaJson(meta: Record<string, unknown>): string {
  return JSON.stringify(Object.fromEntries(Object.keys(meta).sort().map(k => [k, meta[k]])));
}
export function checkText(s: string, what = 'text') {
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s)) fail('INVALID_INPUT', `${what} contains a lone surrogate`);
}
export function checkKey(key: string) {
  if (!key || [...key].some(c => c < ' ' || c === '\x7f') || key.length > 200) fail('INVALID_INPUT', 'key must be 1–200 characters without control characters', {tool: 'remember', arguments: {key: 'decisions/pricing', text: '…'}});
}
export type Version = {kind: string; key: string | null; tags: string; meta: string; private: number; hash: Uint8Array};
export const versionHash = (v: Version) =>
  sha256(['q6v1', v.kind, v.key ?? '', v.tags, v.meta, v.private ? '1' : '0', hex(v.hash)].join('\x1f'));
export const etag = (vh: Uint8Array) => hex(vh).slice(0, 8);
/** Mail fingerprint: the sender, the recipient, the thread ('' for the opening message) and the body. */
export const mailHash = (from: string, to: string, thread: string, body: string) => sha256([from, to, thread, body].join('\x1f'));
