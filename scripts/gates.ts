/** The release gates as one command (TZ 6.0.0, section 7): types, lint, every test including the
 * budget, within the time budget. Red here means no rollout and no release; CI runs the same. */
import {BUDGET} from '../tests/gates/measure.ts';

const steps: [string, string[]][] = [
  ['typecheck', ['bun', 'run', 'typecheck']],
  ['lint', ['bun', 'run', 'lint']],
  ['tests', ['bun', 'test', '--timeout', '30000']],
];
const started = performance.now();
for (const [name, cmd] of steps) {
  const t = performance.now();
  const run = Bun.spawnSync(cmd, {stdout: 'inherit', stderr: 'inherit'});
  const s = ((performance.now() - t) / 1000).toFixed(1);
  if (run.exitCode !== 0) {
    console.error(`gates: ${name} failed after ${s} s`);
    process.exit(1);
  }
  console.log(`gates: ${name} ok in ${s} s`);
}
const total = (performance.now() - started) / 1000;
if (total > BUDGET.gates_seconds) {
  console.error(`gates: ${total.toFixed(0)} s, over the ${BUDGET.gates_seconds} s budget`);
  process.exit(1);
}
console.log(`gates: green in ${total.toFixed(1)} s`);
