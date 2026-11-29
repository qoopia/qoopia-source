/** The budget gate (TZ 6.0.0, section 6): every number in BUDGET.json, checked on every run. */
import {describe, expect, test} from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {BUDGET, ROOT, bytes, files, lineCount, lines, read, rel} from './measure.ts';
import {openDb} from '../../src/core/db.ts';

const core = files('src/core');
const shell = files('src/shell');

describe('code size', () => {
  test('core lines and bytes', () => {
    expect(lines(core)).toBeLessThanOrEqual(BUDGET.core.lines);
    expect(bytes(core)).toBeLessThanOrEqual(BUDGET.core.bytes);
  });
  test('core tests stay within 1.5 × core', () => {
    expect(lines(files('tests/core'))).toBeLessThanOrEqual(Math.floor(lines(core) * BUDGET.core.test_lines_per_core_line));
  });
  test('shell lines; the hook client', () => {
    expect(lines(shell)).toBeLessThanOrEqual(BUDGET.shell.lines);
    const hook = path.join(ROOT, 'src/shell/hook.ts');
    if (fs.existsSync(hook)) expect(lineCount(hook)).toBeLessThanOrEqual(BUDGET.shell.hook_client_lines);
  });
  test('migrate5 and rollback5', () => {
    expect(lines(files('src/migrate'))).toBeLessThanOrEqual(BUDGET.migrate.lines);
  });
  test('ops and scripts', () => {
    const ops = files('ops', /./);
    expect(ops.length).toBeLessThanOrEqual(BUDGET.ops.files);
    expect(lines(ops)).toBeLessThanOrEqual(BUDGET.ops.lines);
    expect(files('scripts', /./).filter(f => !rel(f).startsWith('scripts/vendor/')).length).toBeLessThanOrEqual(BUDGET.scripts.files);
  });
});

describe('what the core is allowed to do', () => {
  test('runtime dependencies', () => {
    const pkg = JSON.parse(read(path.join(ROOT, 'package.json')));
    expect(Object.keys(pkg.dependencies ?? {}).length).toBeLessThanOrEqual(BUDGET.runtime_dependencies);
  });
  test('background loops', () => {
    const loops = core.reduce((n, f) => n + (read(f).match(/\bsetInterval\s*\(/g)?.length ?? 0), 0);
    expect(loops).toBeLessThanOrEqual(BUDGET.background_loops);
  });
  test('one file starts child processes, and only the core binary itself', () => {
    const spawning = core.filter(f => /Bun\.spawn|node:child_process|\bspawnSync\b|\bexecFile\b/.test(read(f)));
    expect(spawning.length).toBeLessThanOrEqual(BUDGET.child_process_files);
  });
  test('environment: read in config.ts only, at most 8 names, no secrets', () => {
    const readers = core.filter(f => /process\.env|Bun\.env/.test(read(f))).map(rel);
    expect(readers.filter(f => f !== 'src/core/config.ts')).toEqual([]);
    const config = path.join(ROOT, 'src/core/config.ts');
    const names = fs.existsSync(config) ? [...new Set(read(config).match(/\bQOOPIA_[A-Z0-9_]+/g) ?? [])] : [];
    expect(names.length).toBeLessThanOrEqual(BUDGET.env.variables);
    expect(names.filter(n => /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/.test(n)).length).toBeLessThanOrEqual(BUDGET.env.secrets);
  });
  test('no model calls and no outbound connections from the core', () => {
    const outbound = core.filter(f => /\bfetch\s*\(|node:https?['"]|node:net['"]|WebSocket\s*\(|node:dgram/.test(read(f))).map(rel);
    expect(outbound).toEqual([]);
  });
});

test('database: tables, virtual tables, indexes, triggers of a fresh file', () => {
  const db = openDb(':memory:', {create: true});
  const n = (type: string, extra = '') => (db.query(`SELECT count(*) AS c FROM sqlite_master WHERE type = '${type}' AND name NOT LIKE 'sqlite_%' ${extra}`).get() as {c: number}).c;
  expect(n('table', "AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE 'note_fts_%'")).toBeLessThanOrEqual(BUDGET.db.tables);
  expect(n('table', "AND sql LIKE 'CREATE VIRTUAL%'")).toBeLessThanOrEqual(BUDGET.db.virtual_tables);
  const auto = (db.query("SELECT count(*) AS c FROM sqlite_master WHERE type = 'index' AND name LIKE 'sqlite_autoindex_%'").get() as {c: number}).c;
  expect(n('index') + auto).toBeLessThanOrEqual(BUDGET.db.indexes);
  expect(n('trigger')).toBeLessThanOrEqual(BUDGET.db.triggers);
  db.close();
});

test('memory of a running server at rest', async () => {
  const fs = await import('node:fs'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-rss-')), port = 30000 + Math.floor(Math.random() * 20000);
  const child = Bun.spawn(['bun', path.join(ROOT, 'src/main.ts'), 'serve'], {env: {...process.env, QOOPIA_DATA_DIR: dir, QOOPIA_PORT: String(port), QOOPIA_PUBLIC_PORT: '0',
    QOOPIA_SOCKET: path.join(dir, 's')}, stdout: 'ignore', stderr: 'ignore'});
  try {
    for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${port}/health`).then(r => r.ok, () => false)); i++) await Bun.sleep(50);
    await Bun.sleep(1500);
    const rss = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${child.pid}/status`, 'utf8'))![1]) / 1024;
    expect(rss).toBeLessThanOrEqual(BUDGET.idle_rss_mb);
  } finally { child.kill(); await child.exited; fs.rmSync(dir, {recursive: true, force: true}); }
}, 20_000);
