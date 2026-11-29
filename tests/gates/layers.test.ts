/** One dependency direction: shell → core, never back (plan §4, П11). The shell talks to the
 * core through its contract (/mcp, /v1/*, the CLI socket) and never opens the database. */
import {expect, test} from 'bun:test';
import {files, imports, read, rel} from './measure.ts';

test('src/core imports nothing from src/shell or src/migrate', () => {
  const bad = files('src/core').flatMap(f => imports(f).filter(s => /(^|\/)(shell|migrate)\//.test(s)).map(s => `${rel(f)} → ${s}`));
  expect(bad).toEqual([]);
});
test('src/shell reaches the core only through its version constant, and never the database', () => {
  const bad = files('src/shell').flatMap(f => [
    ...imports(f).filter(s => /(^|\/)core\//.test(s) && !s.endsWith('core/version.ts')).map(s => `${rel(f)} → ${s}`),
    ...(/bun:sqlite/.test(read(f)) ? [`${rel(f)} → bun:sqlite`] : []),
  ]);
  expect(bad).toEqual([]);
});
