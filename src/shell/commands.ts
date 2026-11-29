/** The package's own commands, routed from main: setup, service, daily, update, open, desktop, tunnel, usage-share. */
import {admin, consent, daily, paths, service, setup, update, usageAggregate} from './package.ts';
import {dashboard, openDashboard, phone} from './dashboard.ts';
import {tunnel} from './tunnel.ts';

export async function shellCommand(command: string, args: string[]): Promise<number | null> {
  const opt = (n: string) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
  const p = paths(opt('root')), out = (v: unknown) => console.log(JSON.stringify(v, null, 1));
  switch (command) {
    case 'setup': { const r = await setup({root: opt('root'), noService: args.includes('--no-service')}); out(r); return r.ok ? 0 : 1; }
    case 'service': out(service(p, args[0] === 'uninstall' ? 'uninstall' : 'install')); return 0;
    case 'daily': out(await daily(p, b => admin(p, b))); return 0;
    case 'update': out(await update(p, !args.includes('--check'))); return 0;
    case 'usage-share': {
      if (args[0] === 'on' || args[0] === 'off') out(consent(p, args[0] === 'on'));
      else out({would_send: await usageAggregate(b => admin(p, b))});
      return 0;
    }
    case 'open': return await openDashboard(p, !args.includes('--no-browser'));
    // Qoopia for Mac asks this on every start: one JSON line, the dashboard address with a one-time code, or why not.
    case 'desktop': { const r = args.includes('--phone') ? await phone(p) : await dashboard(p); console.log(JSON.stringify(r)); return 'url' in r ? 0 : 1; }
    case 'tunnel': out(await tunnel(p, ['on', 'off'].includes(args[0] ?? '') ? args[0]! : 'status')); return 0;
    default: return null;
  }
}
