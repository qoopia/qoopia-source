/** Tolerant input, one module for verbs and script functions (plan §6, rule 2): familiar parameter
 * names are accepted and reported in `fixed`, unknown ones are named in `ignored`, a synonym that
 * contradicts the main field is an error. 115 of 140 script failures of the fleet were a wrong name. */
import {fail} from './errors.ts';

type Type = 'string' | 'number' | 'boolean' | 'list' | 'object' | 'any';
type Spec = {fields: Record<string, Type>; syn: Record<string, string>; example: Record<string, unknown>};
const TEXT = {content: 'text', body: 'text', message: 'text'};
export const SPECS: Record<string, Spec> = {
  recall: {fields: {query: 'string', limit: 'number', kind: 'string', tag: 'string', since: 'string'},
    syn: {q: 'query', search: 'query', text: 'query', k: 'limit', top_k: 'limit', max: 'limit', type: 'tag'}, example: {query: 'release plan', limit: 5}},
  read: {fields: {ids: 'list', max_chars: 'number', from: 'number'},
    syn: {id: 'ids', note_id: 'ids', key: 'ids', keys: 'ids', subject_key: 'ids', note_ids: 'ids'}, example: {ids: ['01A']}},
  remember: {fields: {text: 'string', key: 'string', id: 'string', kind: 'string', tags: 'list', meta: 'object', private: 'boolean', if_match: 'string'},
    syn: {...TEXT, subject_key: 'key', note_id: 'id', supersedes_id: 'id', metadata: 'meta', etag: 'if_match'}, example: {text: 'What to remember.'}},
  send: {fields: {to: 'string', text: 'string', re: 'string', thread: 'string', key: 'string'},
    syn: {...TEXT, to_agent: 'to', recipient: 'to', agent: 'to', message_id: 're', reply_to: 're', in_reply_to: 're', parent_message_id: 're',
      reply_to_message_id: 're', session_id: 'thread', thread_id: 'thread', idempotency_key: 'key'}, example: {to: 'liam', text: '…'}},
  inbox: {fields: {limit: 'number', all: 'boolean'}, syn: {k: 'limit', max: 'limit'}, example: {}},
  brief: {fields: {}, syn: {}, example: {}},
  script: {fields: {code: 'string', input: 'any'}, syn: {script: 'code', js: 'code', source: 'code', data: 'input', args: 'input'}, example: {code: 'return await qoopia.brief();'}},
};

/** Arguments of `verb` in their canonical names and types, with what was fixed and what was ignored. */
export function normalize(verb: string, raw: unknown) {
  const spec = SPECS[verb]!;
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) fail('INVALID_INPUT', `${verb} takes an object of named arguments`, {tool: verb, arguments: spec.example});
  const src = {...(raw as Record<string, unknown>)}, args: Record<string, unknown> = {}, fixed: string[] = [], ignored: string[] = [];
  if (verb === 'remember' && typeof src.title === 'string') {
    src.text = src.title + (typeof (src.text ?? src.content ?? src.body) === 'string' ? '\n' + (src.text ?? src.content ?? src.body) : '');
    delete src.content; delete src.body;
    fixed.push('title->text');
  }
  for (const [k, v] of Object.entries(src)) {
    if (k === 'title' || v === undefined) continue;
    const name = k in spec.fields ? k : spec.syn[k];
    if (!name) { ignored.push(k); continue; }
    if (name !== k) {
      if (name in src && JSON.stringify(src[name]) !== JSON.stringify(v)) fail('INVALID_INPUT', `${k} and ${name} disagree; pass only ${name}`, {tool: verb, arguments: spec.example});
      fixed.push(`${k}->${name}`);
    }
    args[name] = coerce(verb, name, spec.fields[name]!, v, fixed);
  }
  return {args, fixed, ignored};
}
function coerce(verb: string, name: string, type: Type, v: unknown, fixed: string[]): unknown {
  const bad = (what: string) => fail('INVALID_INPUT', `${name} must be ${what}`, {tool: verb, arguments: SPECS[verb]!.example});
  if (v === null && type !== 'any') return undefined;
  switch (type) {
    case 'string': return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : bad('text');
    case 'number':
      if (typeof v === 'number') return v;
      if (typeof v === 'string' && /^\d+$/.test(v)) { fixed.push(`${name}: text->number`); return Number(v); }
      return bad('a number');
    case 'boolean': return typeof v === 'boolean' ? v : v === 'true' || v === 'false' ? v === 'true' : bad('true or false');
    case 'list':
      if (Array.isArray(v)) return v;
      if (typeof v === 'string') { fixed.push(`${name}: text->list`); return [v]; }
      return bad('a list');
    case 'object': return typeof v === 'object' && !Array.isArray(v) ? v : bad('an object');
    default: return v;
  }
}
