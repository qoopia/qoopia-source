/** The hash contract v1 (plan §5): the two published vectors and the rules around them. */
import {expect, test} from 'bun:test';
import {etag, hex, mailHash, sha256, tagsJson, metaJson, versionHash} from '../../src/core/hash.ts';

test('vector 1: body hash', () => {
  expect(hex(sha256('hello\n'))).toBe('5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03');
});
test('vector 2: version hash and etag', () => {
  const vh = versionHash({kind: 'note', key: null, tags: '[]', meta: '{}', private: 0, hash: sha256('hello\n')});
  expect(hex(vh)).toBe('b471748558be767319c30db27455625f9dde145ade2145df978e207ac4a34585');
  expect(etag(vh)).toBe('b4717485');
});
test('tags are sorted without repeats; meta keys are sorted at the top level', () => {
  expect(tagsJson(['b', 'a', 'b', ' '])).toBe('["a","b"]');
  expect(metaJson({z: 1, a: {y: 2, b: 1}})).toBe('{"a":{"y":2,"b":1},"z":1}');
});
test('a letter opening a thread hashes with an empty thread', () => {
  expect(hex(mailHash('A', 'B', '', 'hi'))).not.toBe(hex(mailHash('A', 'B', 'T', 'hi')));
});
