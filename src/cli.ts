/** The owner's CLI: `qoopia agent add tim`, `qoopia oauth approve QX7-K2M`, `qoopia snapshot`… It talks to
 * the running server over its unix socket; with no server running it opens the file itself. */
import fs from 'node:fs';
import {config, dbFile} from './core/config.ts';
import {openDb} from './core/db.ts';
import {byN} from './core/agents.ts';
import {adminOp} from './core/admin.ts';
import {QError} from './core/errors.ts';

const HELP = `qoopia — memory and mail for AI agents
  serve                                   run the server
  status | fsck | usage [days]            look at the installation
  snapshot [dir]                          a byte-exact copy of memory.db (keeps 7)
  agent list | add <name> [--role r] [--steward] [--review] [--runtime name] | disable <name> | rotate <name>
  agent set <name> [--runtime name|none] [--steward on|off] [--review on|off] [--role r]
  oauth pending | approve <code> [--agent name]
  erase <id|session/id>                   delete a record for good
  migrate5 <5.0 file> <new memory.db> [--export dir]
  admin <op> [json]                       any owner operation`;

async function op(body: Record<string, unknown>) {
  if (fs.existsSync(config.socket)) {
    try {
      const r = await fetch('http://qoopia/v1/admin', {unix: config.socket, method: 'POST', body: JSON.stringify(body), headers: {'content-type': 'application/json'}} as RequestInit);
      return await r.json();
    } catch (e) { if (!String(e).includes('ECONNREFUSED') && !String(e).includes('ENOENT')) throw e; }
  }
  const db = openDb(dbFile(), {create: body.op === 'agent.add'});
  try {
    const owner = db.query("SELECT n FROM agent WHERE role = 'owner' AND disabled IS NULL ORDER BY n LIMIT 1").get() as {n: number} | null;
    if (!owner && body.op !== 'agent.add') throw new QError('NOT_FOUND', 'no owner agent: qoopia agent add <name> --role owner');
    const who = owner ? byN(db, owner.n)! : ({n: 0, ws: 'main', role: 'owner'} as never);
    return await adminOp(db, {agent: who, via: 'cli', auth: 'local', scope: 'write', keyId: null}, body);
  } catch (e) { return e instanceof QError ? e.toJSON() : {error: 'INTERNAL', message: String(e)}; } finally { db.close(); }
}
/** Runs a CLI command; null when `command` is not one of these. */
export async function cli(command: string | undefined, args: string[]): Promise<number | null> {
  const opt = (name: string) => { const i = args.indexOf('--' + name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, v && !v.startsWith('--') ? 2 : 1); return v && !v.startsWith('--') ? v : 'on'; };
  const flag = (v: string | undefined) => (v === undefined ? undefined : v !== 'off' && v !== 'no');
  let body: Record<string, unknown>;
  switch (command) {
    case 'help': case '--help': case undefined: console.log(HELP); return 0;
    case 'status': case 'fsck': body = {op: command}; break;
    case 'usage': body = {op: 'usage', days: Number(args[0] ?? 60)}; break;
    case 'snapshot': body = {op: 'snapshot', ...(args[0] ? {dir: args[0]} : {})}; break;
    case 'erase': body = {op: 'erase', ref: args[0]}; break;
    case 'admin': body = {op: args[0], ...(args[1] ? JSON.parse(args[1]) : {})}; break;
    case 'oauth': body = args[0] === 'approve' ? {op: 'oauth.approve', agent: opt('agent'), code: args[1]} : {op: 'oauth.pending'}; break;
    case 'agent': {
      const sub = args.shift(), role = opt('role'), runtime = opt('runtime'), steward = flag(opt('steward')), review = flag(opt('review')), ws = opt('ws');
      const name = args[0];
      body = sub === 'add' ? {op: 'agent.add', name, role, runtime, steward, review, ws}
        : sub === 'set' ? {op: 'agent.set', name, role, steward, review, runtime: runtime === 'none' ? null : runtime}
        : sub === 'disable' || sub === 'rotate' ? {op: 'agent.' + sub, name} : {op: 'agents'};
      break;
    }
    default: return null;
  }
  const r = await op(body);
  console.log(JSON.stringify(r, null, 1));
  return r && typeof r === 'object' && 'error' in r ? 1 : 0;
}
