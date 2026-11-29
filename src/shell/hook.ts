/** `qoopia hook`: one client per machine for Claude Code and Codex (plan §6А, ≤ 300 lines). SessionStart
 * takes the start block; the end of a turn sends the new turns of the transcript (text only); PreCompact
 * and SessionEnd also write the checkpoint, a plain excerpt without any model. Installed and removed as
 * a plugin: `qoopia hook install --runtime claude_code --url … --key …`. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {VERSION} from '../core/version.ts';

type Config = {url: string; key: string; runtime: 'claude_code' | 'codex'};
type Hook = {hook_event_name?: string; session_id?: string; transcript_path?: string; cwd?: string; source?: string};
type Turn = {uid: string; role: 'user' | 'assistant'; at?: string; text: string};
const EVENTS = ['SessionStart', 'Stop', 'PreCompact', 'SessionEnd'];
const NOISE = /^\s*(?:<(?:local-command-std(?:out|err)|bash-std(?:out|err)|command-(?:name|message|args))>|# AGENTS\.md instructions\b|<environment_context>|<user_instructions>|Caveat: The messages below)/;

const blocks = (c: unknown): string[] => typeof c === 'string' ? [c] : Array.isArray(c) ? c.flatMap(b => (b && typeof b === 'object' && 'text' in b && typeof b.text === 'string'
  && ['text', 'input_text', 'output_text'].includes((b as {type?: string}).type ?? 'text') ? [b.text] : [])) : [];
/** What the human and the agent said, from one transcript line; tool calls and their output stay out. */
export function turnsOf(line: string, runtime: Config['runtime']): Turn[] {
  let row: any;
  try { row = JSON.parse(line); } catch { return []; }
  const out: Turn[] = [], add = (role: unknown, text: string, uid: string, at?: string) => {
    if ((role === 'user' || role === 'assistant') && text.trim() && !NOISE.test(text)) out.push({uid, role, at, text: text.slice(0, 32_000)});
  };
  if (runtime === 'claude_code' && (row?.type === 'user' || row?.type === 'assistant') && !row.isSidechain && row.toolUseResult === undefined) {
    const content = row.message?.content;
    if (Array.isArray(content) && content.some((b: {type?: string}) => b?.type === 'tool_result')) return [];
    blocks(content).forEach((t, i) => add(row.message?.role ?? row.type, t, `${row.uuid}:${i}`, row.timestamp));
  } else if (runtime === 'codex' && row?.type === 'response_item' && row.payload?.type === 'message') {
    add(row.payload.role, blocks(row.payload.content).join('\n'), String(Bun.hash(line)), row.timestamp);
  }
  return out;
}
/** New turns since the cursor of this session; the cursor moves only after the server took them. */
function newTurns(file: string, cursor: string, runtime: Config['runtime']) {
  const from = Number(fs.existsSync(cursor) ? fs.readFileSync(cursor, 'utf8') : 0) || 0;
  if (!fs.existsSync(file)) return {turns: [] as Turn[], end: from};
  const size = fs.statSync(file).size, start = from > size ? 0 : from;
  const fd = fs.openSync(file, 'r'), buf = Buffer.alloc(Math.min(size - start, 8 << 20));
  fs.readSync(fd, buf, 0, buf.length, start);
  fs.closeSync(fd);
  const text = buf.toString('utf8'), whole = text.slice(0, text.lastIndexOf('\n') + 1);
  return {turns: whole.split('\n').filter(Boolean).flatMap(l => turnsOf(l, runtime)), end: start + Buffer.byteLength(whole)};
}
const call = (c: Config, method: string, p: string, body?: unknown, ms = 5000) => fetch(c.url.replace(/\/+$/, '') + p, {method,
  headers: {authorization: 'Bearer ' + c.key, 'content-type': 'application/json', 'x-qoopia-hook': VERSION}, body: body === undefined ? undefined : JSON.stringify(body),
  signal: AbortSignal.timeout(ms)});

/** One hook event: the event JSON arrives on stdin; for SessionStart the start block goes to stdout. */
export async function runHook(configFile: string, input: string) {
  const c = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Config;
  const h = JSON.parse(input || '{}') as Hook, event = h.hook_event_name ?? '', project = h.cwd ?? process.cwd();
  if (event === 'SessionStart') {
    const ev = ({resume: 'resume', compact: 'compact', clear: 'clear'} as Record<string, string>)[h.source ?? ''] ?? 'startup';
    try {
      const r = await call(c, 'GET', `/v1/brief?event=${ev}&project=${encodeURIComponent(project)}&session=${encodeURIComponent(h.session_id ?? '')}`);
      if (r.ok) return JSON.stringify({hookSpecificOutput: {hookEventName: 'SessionStart', additionalContext: await r.text()}});
    } catch { /* no memory this time: the session starts anyway */ }
    return '';
  }
  if (!h.session_id || !h.transcript_path) return '';
  const dir = path.join(path.dirname(configFile), 'cursors');
  fs.mkdirSync(dir, {recursive: true, mode: 0o700});
  const cursor = path.join(dir, h.session_id.replace(/[^\w.-]/g, '_'));
  const {turns, end} = newTurns(h.transcript_path, cursor, c.runtime);
  for (let i = 0; i < turns.length; i += 200) {
    const r = await call(c, 'POST', '/v1/turns', {session: h.session_id, project, turns: turns.slice(i, i + 200)}).catch(() => null);
    if (!r?.ok) return '';
  }
  fs.writeFileSync(cursor, String(end));
  if (event === 'PreCompact' || event === 'SessionEnd') {
    const lines: string[] = [];
    let size = 0;
    for (const t of newTurns(h.transcript_path, '/nonexistent', c.runtime).turns.slice(-40).reverse()) {
      const line = `[${t.role}] ${t.text.replace(/\s+/g, ' ').slice(0, 600)}`;
      if (size + line.length > 7400) break;
      lines.unshift(line);
      size += line.length + 1;
    }
    const text = `Session ${h.session_id} in ${project}, ${event === 'PreCompact' ? 'before compaction' : 'ended'} ${new Date().toISOString().slice(0, 16)}Z.\nLast turns:\n${lines.join('\n')}`;
    await call(c, 'PUT', '/v1/checkpoint', {project, text}, 2000).catch(() => null);
  }
  return '';
}

const home = os.homedir();
const profile = (runtime: Config['runtime'], given?: string) => given ?? (runtime === 'codex' ? process.env.CODEX_HOME ?? path.join(home, '.codex') : process.env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude'));
/** Adds (or with `remove` takes out) the hooks and the MCP server in the runtime's own settings. */
export function install(o: {runtime: Config['runtime']; url?: string; key?: string; profile?: string; binary?: string; remove?: boolean}) {
  const dir = profile(o.runtime, o.profile), cfg = path.join(dir, 'qoopia-hook.json');
  const command = `'${o.binary ?? process.execPath}' hook run --config '${cfg}'`;
  const hooksFile = path.join(dir, o.runtime === 'codex' ? 'hooks.json' : 'settings.json');
  const settings = fs.existsSync(hooksFile) ? JSON.parse(fs.readFileSync(hooksFile, 'utf8')) : {};
  settings.hooks ??= {};
  for (const ev of EVENTS) {
    const kept = (settings.hooks[ev] ?? []).filter((g: {hooks?: {command?: string}[]}) => !g.hooks?.some(x => /\bhook run --config\b|\bmemory-hook\b/.test(x.command ?? '')));
    settings.hooks[ev] = o.remove ? kept : [...kept, {hooks: [{type: 'command', command, timeout: ev === 'SessionEnd' ? 3 : 10}]}];
    if (!settings.hooks[ev].length) delete settings.hooks[ev];
  }
  // Claude Code reads MCP servers from .claude.json beside its profile (the home folder for ~/.claude), not settings.json.
  if (settings.mcpServers?.qoopia) { delete settings.mcpServers.qoopia; if (!Object.keys(settings.mcpServers).length) delete settings.mcpServers; }
  if (o.runtime === 'claude_code') {
    const file = path.join(dir === path.join(home, '.claude') ? home : dir, '.claude.json');
    const user = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    user.mcpServers ??= {};
    if (o.remove) delete user.mcpServers.qoopia;
    else user.mcpServers.qoopia = {type: 'http', url: o.url!.replace(/\/+$/, '') + '/mcp', headers: {Authorization: 'Bearer ' + o.key}};
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file + '.qoopia-tmp', JSON.stringify(user, null, 2) + '\n', {mode: 0o600});
    fs.renameSync(file + '.qoopia-tmp', file);
  }
  fs.mkdirSync(dir, {recursive: true});
  if (fs.existsSync(hooksFile)) fs.copyFileSync(hooksFile, hooksFile + '.before-qoopia');
  fs.writeFileSync(hooksFile, JSON.stringify(settings, null, 2) + '\n');
  if (o.remove) { fs.rmSync(cfg, {force: true}); return {removed: hooksFile}; }
  fs.writeFileSync(cfg, JSON.stringify({url: o.url!, key: o.key!, runtime: o.runtime} satisfies Config, null, 1), {mode: 0o600});
  if (o.runtime === 'codex') {
    const toml = path.join(dir, 'config.toml'), text = fs.existsSync(toml) ? fs.readFileSync(toml, 'utf8') : '';
    const block = `[mcp_servers.qoopia]\nurl = "${o.url!.replace(/\/+$/, '')}/mcp"\nhttp_headers = { Authorization = "Bearer ${o.key}" }\n`;
    fs.writeFileSync(toml, text.replace(/\[mcp_servers\.qoopia\][\s\S]*?(?=\n\[|$)/, '').trimEnd() + '\n\n' + block, {mode: 0o600});
  }
  return {hooks: hooksFile, config: cfg, next: o.runtime === 'codex' ? 'Trust the Qoopia hooks once in Codex /hooks.' : 'Open a new Claude Code session.'};
}
export async function hookCommand(args: string[]) {
  const opt = (n: string) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
  const sub = args[0];
  if (sub === 'run') { process.stdout.write(await runHook(opt('config')!, await Bun.stdin.text())); return 0; }
  if (sub === 'install' || sub === 'uninstall') {
    const runtime = (opt('runtime') ?? 'claude_code') as Config['runtime'];
    if (sub === 'install' && (!opt('url') || !opt('key'))) { console.error('qoopia hook install --runtime claude_code|codex --url <server> --key <agent key> [--profile dir]'); return 2; }
    console.log(JSON.stringify(install({runtime, url: opt('url'), key: opt('key'), profile: opt('profile'), remove: sub === 'uninstall'}), null, 1));
    return 0;
  }
  console.error('qoopia hook install | uninstall | run');
  return 2;
}
