/** remember and read: idempotency by fingerprint, versions, keys, rights, spaces, privacy, secrets, rules. */
import {afterAll, describe, expect, test} from 'bun:test';
import {read, remember} from '../../src/core/notes.ts';
import {readSession} from '../../src/core/turns.ts';
import {fresh} from './helpers.ts';

const f = fresh();
afterAll(f.close);
const tim = f.who(f.tim), aidan = f.who(f.aidan);
const session = (ref: string) => readSession(f.db, tim, ref, {});
const open = (who = tim, ids: string[]) => read(f.db, who, {ids}, session).items as any[];

describe('remember', () => {
  test('the same text again is unchanged, by key and without one', () => {
    const a = remember(f.db, tim, {text: 'Backup at 05:15', key: 'state/backup'});
    expect(a.result).toBe('created');
    expect(remember(f.db, tim, {text: 'Backup at 05:15', key: 'state/backup'})).toEqual({id: a.id, etag: a.etag, result: 'unchanged'});
    const b = remember(f.db, tim, {text: 'A loose fact'});
    expect(remember(f.db, tim, {text: 'A loose fact'})).toEqual({id: b.id, etag: b.etag, result: 'unchanged'});
  });
  test('an update keeps earlier versions, ten at most', () => {
    const a = remember(f.db, tim, {text: 'v0', key: 'counter'});
    for (let i = 1; i <= 12; i++) expect(remember(f.db, tim, {text: 'v' + i, key: 'counter'}).result).toBe('updated');
    const n = f.db.query('SELECT n FROM note WHERE id = ?').get(a.id) as {n: number};
    expect((f.db.query('SELECT count(*) AS c FROM note_old WHERE n = ?').get(n.n) as {c: number}).c).toBe(10);
    expect(open(tim, ['counter'])[0].text).toBe('v12');
  });
  test('tags replace, meta merges and null removes a key', () => {
    const a = remember(f.db, tim, {text: 'tagged', key: 't', tags: ['x', 'y'], meta: {a: 1, b: 2}});
    remember(f.db, tim, {id: a.id, tags: ['z'], meta: {b: null, c: 3}});
    const [n] = open(tim, [a.id]);
    expect(n.tags).toEqual(['z']);
    expect(n.meta).toEqual({a: 1, c: 3});
  });
  test('another author needs if_match; a stale etag is a conflict', () => {
    const a = remember(f.db, tim, {text: 'tim owns this', key: 'owned'});
    expect(() => remember(f.db, aidan, {id: a.id, text: 'aidan edits'})).toThrow(/wrote this note|only its author/);
    const steward = f.who(f.liam);
    expect(() => remember(f.db, steward, {id: a.id, text: 'liam edits'})).toThrow(/if_match/);
    expect(() => remember(f.db, steward, {id: a.id, text: 'liam edits', if_match: '00000000'})).toThrow(/changed since/);
    expect(remember(f.db, steward, {id: a.id, text: 'liam edits', if_match: a.etag}).result).toBe('updated');
  });
  test('a read-only connection cannot write', () => {
    expect(() => remember(f.db, f.who(f.tim, 'read'), {text: 'nope'})).toThrow(/only read/);
  });
  test('known secrets are cut and named', () => {
    const r = remember(f.db, tim, {text: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789 here'}) as any;
    expect(r.redacted).toEqual(['github-pat']);
    expect(open(tim, [r.id])[0].text).toBe('token [REDACTED:github-pat] here');
  });
  test('rules: own by default, for everyone only by a steward, budget checked on write', () => {
    expect(() => remember(f.db, tim, {kind: 'rule', text: 'x', meta: {for: '*'}})).toThrow(/steward or the owner/);
    expect(remember(f.db, f.who(f.liam), {kind: 'rule', text: 'Never print secrets', meta: {for: '*'}}).result).toBe('created');
    remember(f.db, tim, {kind: 'rule', text: 'r'.repeat(3970)});
    expect(() => remember(f.db, tim, {kind: 'rule', text: 'one more rule'})).toThrow(/may total 4000/);
  });
  test('a checkpoint holds 8 000 characters', () => {
    expect(() => remember(f.db, tim, {kind: 'checkpoint', key: 'handoff', text: 'x'.repeat(8001)})).toThrow(/8000/);
  });
  test('same_title points at an earlier note with the same first line', () => {
    const a = remember(f.db, tim, {text: 'Release plan for 6.0\nfirst'});
    expect((remember(f.db, tim, {text: 'Release plan for 6.0\nsecond'}) as any).same_title).toBe(a.id);
  });
});

describe('read', () => {
  test('by id, own key and author/key; long text continues with from', () => {
    const a = remember(f.db, tim, {text: 'x'.repeat(7000), key: 'long'});
    const [one] = open(tim, [a.id]);
    expect(one.text.length).toBe(6000);
    expect(one.more).toBe(1000);
    expect(read(f.db, tim, {ids: ['long'], from: 6000}, session).items[0]).toMatchObject({more: 0, from: 6000});
    expect(open(aidan, ['tim/long'])[0].id).toBe(a.id);
  });
  test('private notes and other spaces stay invisible', () => {
    const p = remember(f.db, tim, {text: 'private thing', private: true});
    expect(open(aidan, [p.id])[0].error).toBe('NOT_FOUND');
    expect(open(f.who(f.owner), [p.id])[0].id).toBe(p.id);
    const x = remember(f.db, f.who(f.xy), {text: 'family note'});
    expect(open(f.who(f.owner), [x.id])[0].error).toBe('NOT_FOUND');
  });
});
