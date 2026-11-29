/** recall: an id or key first, exactly `limit` rows, snippets around the match, weak and degraded marks. */
import {afterAll, beforeAll, expect, test} from 'bun:test';
import {indexStep, loadIndex, stopEmbedder} from '../../src/core/embed.ts';
import {remember} from '../../src/core/notes.ts';
import {ftsMatch, recall} from '../../src/core/search.ts';
import {fresh} from './helpers.ts';

const f = fresh();
const tim = f.who(f.tim);
let pricing = '';
beforeAll(async () => {
  pricing = remember(f.db, tim, {text: 'Pricing decision\nThe plan costs 20 dollars a month from December', key: 'decisions/pricing'}).id;
  remember(f.db, tim, {text: 'Резервное копирование запускается в 05:15 после облачной копии'});
  remember(f.db, tim, {text: 'Release checklist: gates, rehearsal, rollout window of fifteen minutes'});
  for (let i = 0; i < 8; i++) remember(f.db, tim, {text: `Filler note ${i} about the garden and the weather`});
  remember(f.db, tim, {text: 'long '.repeat(400) + 'needle in the middle ' + 'tail '.repeat(400)});
  loadIndex(f.db);
  while (await indexStep(f.db)) { /* embed everything */ }
}, 120_000);
afterAll(() => { stopEmbedder(); f.close(); });

test('the FTS expression quotes terms, drops stop words and adds Russian stems', () => {
  expect(ftsMatch('the backup')).toBe('"backup"*');
  expect(ftsMatch('миграцию')).toBe('("миграцию"* OR "миграц"*)');
  expect(ftsMatch('"()')).toBe('');
});
test('a key as the query comes first', async () => {
  const r = await recall(f.db, tim, {query: 'decisions/pricing'}) as any;
  expect(r.hits[0].id).toBe(pricing);
});
test('exactly limit rows, and how many are left', async () => {
  const r = await recall(f.db, tim, {query: 'garden weather', limit: 3}) as any;
  expect(r.hits.length).toBe(3);
  expect(r.left).toBeGreaterThan(0);
});
test('Russian forms match; meaning matches across languages', async () => {
  expect((await recall(f.db, tim, {query: 'резервного копирования'}) as any).hits[0].text).toContain('05:15');
  expect((await recall(f.db, tim, {query: 'when does the backup run'}) as any).hits.slice(0, 3).some((h: any) => h.text.includes('05:15'))).toBe(true);
});
test('a long note shows 600 characters around the match', async () => {
  const h = (await recall(f.db, tim, {query: 'needle'}) as any).hits[0];
  expect(h.text).toContain('needle');
  expect(h.text.length).toBe(600);
  expect(h.more).toBeGreaterThan(0);
});
test('a question memory cannot answer is marked weak', async () => {
  expect((await recall(f.db, tim, {query: 'veterinarian of our dog'}) as any).weak).toBe(true);
});
test('without a query: the newest notes; kind filters', async () => {
  const r = await recall(f.db, tim, {limit: 2}) as any;
  expect(r.hits.length).toBe(2);
  remember(f.db, tim, {kind: 'rule', text: 'Answer in Russian'});
  expect((await recall(f.db, tim, {kind: 'rule'}) as any).hits.map((h: any) => h.kind)).toEqual(['rule']);
});
