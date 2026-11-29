/** Stable bytes (plan §6, rule 1): both tool lists, both instructions and the start block rendered on a
 * fixed synthetic memory hash to one committed value. Changing it is a deliberate step of a release. */
import {expect, test} from 'bun:test';
import {createHash} from 'node:crypto';
import {openDb} from '../../src/core/db.ts';
import {addAgent} from '../../src/core/agents.ts';
import {remember} from '../../src/core/notes.ts';
import {brief} from '../../src/core/brief.ts';
import surface from '../../src/core/surface.json';

const GOLDEN = 'bfcf4c198170bd6714c7420f4ef73305b853e87fef1a2b45801a69ec6027d392';
test('the surface and the start block hash to the committed value', () => {
  const db = openDb(':memory:', {create: true});
  const liam = addAgent(db, {name: 'liam', steward: true}).agent, tim = addAgent(db, {name: 'tim'}).agent;
  const w = (a: typeof tim) => ({agent: a, via: 'cli' as const, auth: 'local' as const, scope: 'write' as const, keyId: null});
  remember(db, w(liam), {kind: 'rule', text: 'Never print secrets.', meta: {for: '*'}});
  remember(db, w(tim), {kind: 'rule', text: 'Answer the owner in Russian.'});
  remember(db, w(tim), {kind: 'checkpoint', key: 'cp/q6', text: 'Where I stopped: the gates are green.'});
  db.run("UPDATE note SET at = 1795000000000, created = 1795000000000, id = 'N' || n");
  const block = brief(db, tim, {project: 'q6', now: 1795000000000});
  const hash = createHash('sha256').update(JSON.stringify(surface)).update(block).digest('hex');
  expect(block.length).toBeGreaterThan(50);
  expect(hash).toBe(GOLDEN);
});
