/** The official MCP conformance suite (@modelcontextprotocol/conformance, server scenarios) against a
 * throw-away 6.0 server with synthetic data. Gate 3 (TZ §7). Expected failures and why: the baseline
 * file. `bun scripts/mcp-conformance.ts` */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q6-conformance-'));
const port = 20000 + Math.floor(Math.random() * 20000);
Object.assign(process.env, {QOOPIA_DATA_DIR: dir, QOOPIA_PORT: String(port), QOOPIA_PUBLIC_PORT: '0', QOOPIA_SOCKET: path.join(dir, 'q.sock')});
const {openDb} = await import('../src/core/db.ts');
const {addAgent} = await import('../src/core/agents.ts');
const setup = openDb(path.join(dir, 'memory.db'), {create: true});
addAgent(setup, {name: 'owner', role: 'owner'});
const {key} = addAgent(setup, {name: 'conformance'});
setup.close();
const {serve} = await import('../src/core/server.ts');
const server = serve();
// The suite has no auth option: a loopback proxy adds the agent's key.
const proxy = Bun.serve({port: 0, hostname: '127.0.0.1', fetch: async req => {
  const url = new URL(req.url), headers = new Headers(req.headers);
  headers.set('authorization', 'Bearer ' + key);
  return fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {method: req.method, headers, body: req.body, redirect: 'manual'});
}});
const run = Bun.spawn(['bunx', '@modelcontextprotocol/conformance@0.1.16', 'server', '--url', `http://127.0.0.1:${proxy.port}/mcp`,
  '--expected-failures', path.join(import.meta.dir, '../.github/conformance/server-baseline.yml')], {stdout: 'inherit', stderr: 'inherit'});
const code = await run.exited;
proxy.stop(true);
for (const s of server.servers) s.stop(true);
fs.rmSync(dir, {recursive: true, force: true});
process.exit(code);
