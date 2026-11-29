#!/usr/bin/env bun
/** The one `qoopia` binary: the core server, its executor and CLI, the move from 5.0, the shell commands. */
import {VERSION} from './core/version.ts';

const [command, ...args] = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const out = (v: unknown) => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
switch (command) {
  case 'version': case '--version': out(VERSION); break;
  case 'serve': (await import('./core/server.ts')).serve(); break;
  case 'sandbox': (await import('./core/sandbox-guest.ts')).runGuest(); break;
  case 'wake': await (await import('./shell/wake.ts')).runWake(); break;
  case 'hook': process.exit(await (await import('./shell/hook.ts')).hookCommand(args));
  case 'migrate5': {
    const exportDir = flag('--export'), [src, dest] = args;
    if (!src || !dest) { console.error('qoopia migrate5 <5.0 file> <new memory.db> [--export <dir>]'); process.exit(2); }
    const report = await (await import('./migrate/migrate5.ts')).migrate5(src, dest, {exportDir});
    out(report);
    process.exit(report.ok ? 0 : 1);
  }
  case 'rollback5': {
    const [memory, frozen, dest] = args;
    if (!memory || !frozen || !dest) { console.error('qoopia rollback5 <memory.db> <frozen 5.0 file> <new 5.0 file>'); process.exit(2); }
    out((await import('./migrate/rollback5.ts')).rollback5(memory, frozen, dest));
    break;
  }
  // falls through only on a bug: migrate5 always exits
  default: {
    const shell = await (await import('./shell/commands.ts')).shellCommand(command ?? '', args);
    if (shell !== null) process.exit(shell);
    const {cli} = await import('./cli.ts');
    const code = await cli(command, args);
    if (code !== null) process.exit(code);
    console.error(`qoopia ${VERSION}: unknown command ${command ?? '(none)'}; try qoopia help`);
    process.exit(2);
  }
}
