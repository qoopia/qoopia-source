/** Builds the downloadable package for one target (stages: assemble, then seal; a Mac build is code-signed
 * and notarized between them, on the Mac): the compiled `qoopia` (core, shell, executor and the
 * embedding worker in one binary), the model, notices, a manifest of every file's SHA-256 signed with
 * Ed25519, and the archive with its release entry (archive and whole-entry signatures, see releaseMessage). Signing: --publisher <signer command> with
 * --public-key <pem>, or --fixture (a throw-away key; never for release).
 *   bun scripts/build-package.ts --target linux-x64|darwin-arm64 --out <new dir> (--fixture | --publisher <cmd> --public-key <pem>) */
import {generateKeyPairSync, sign} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pkg from '../package.json';
import {releaseMessage} from '../src/shell/package.ts';

const args = process.argv.slice(2), opt = (n: string) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
const target = opt('target') ?? 'linux-x64', out = path.resolve(opt('out') ?? ''), stage = opt('stage') ?? 'all';
if (!['linux-x64', 'darwin-arm64'].includes(target)) throw new Error('--target linux-x64 or darwin-arm64');
if (!opt('out') || (stage !== 'seal' && fs.existsSync(out))) throw new Error('--out must be a new directory (or the assembled one with --stage seal)');
const fixture = args.includes('--fixture'), signer = opt('publisher');
if (fixture === !!signer) throw new Error('choose exactly one: --fixture or --publisher <signer>');
const pair = fixture ? generateKeyPairSync('ed25519') : null;
const publicPem = fixture ? pair!.publicKey.export({type: 'spki', format: 'pem'}).toString() : fs.readFileSync(opt('public-key')!, 'utf8');
const signBytes = (bytes: Uint8Array): string => {
  if (fixture) return sign(null, bytes, pair!.privateKey).toString('base64');
  const r = Bun.spawnSync(['sh', '-c', signer!], {stdin: bytes, stdout: 'pipe', stderr: 'inherit'});
  if (r.exitCode !== 0) throw new Error('the publisher signer refused');
  return Buffer.from(r.stdout).toString('base64');
};
const sha = (b: Uint8Array) => new Bun.CryptoHasher('sha256').update(b).digest('hex');
const git = Bun.spawnSync(['git', 'rev-parse', 'HEAD']).stdout.toString().trim();
const dir = path.join(out, `qoopia-${pkg.version}`);
if (stage !== 'seal') assemble();
if (stage === 'assemble') { console.log(JSON.stringify({assembled: dir})); process.exit(0); }
seal();

function assemble() {
fs.mkdirSync(dir, {recursive: true});

const compile = Bun.spawnSync(['bun', 'build', 'src/main.ts', 'src/core/embed-worker.ts', '--compile', `--target=bun-${target}`, '--minify-syntax',
  '--no-compile-autoload-dotenv', '--no-compile-autoload-bunfig', '--define', `QOOPIA_PINNED_KEY=${JSON.stringify(publicPem)}`, '--outfile', path.join(dir, 'qoopia')], {stdout: 'inherit', stderr: 'inherit'});
if (compile.exitCode !== 0) throw new Error('compile failed');
fs.cpSync('models', path.join(dir, 'models'), {recursive: true, filter: f => !f.endsWith('.tmp')});
const notices = ['Qoopia ' + pkg.version + ' — MIT.\n' + fs.readFileSync('LICENSE', 'utf8')];
for (const f of fs.readdirSync('scripts/vendor/licenses').filter(f => !f.endsWith('.json')).sort()) notices.push(`--- ${f}\n` + fs.readFileSync(path.join('scripts/vendor/licenses', f), 'utf8'));
for (const d of [...Object.keys(pkg.dependencies), 'onnxruntime-web']) for (const n of ['LICENSE', 'LICENSE.md', 'LICENSE.txt'])
  if (fs.existsSync(`node_modules/${d}/${n}`)) notices.push(`--- ${d}\n` + fs.readFileSync(`node_modules/${d}/${n}`, 'utf8'));
notices.push('--- multilingual-e5-small (MIT), Microsoft; ONNX conversion by Xenova. Files and digests: models/MODEL-NOTICE.json.');
fs.writeFileSync(path.join(dir, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'));
fs.writeFileSync(path.join(dir, 'START-HERE.txt'), `Qoopia ${pkg.version} — memory and mail for AI agents.

Install or update in place:   ./qoopia setup
  · moves a Qoopia 5.0 installation of this account (its file stays untouched beside the new one),
    or starts a new one and writes the owner's key to the data folder (owner.key, readable by you only);
  · installs the service (${target.startsWith('darwin') ? 'launchd' : 'systemd --user'}): the server and one daily job (snapshot, update check).
Dashboard:                    ./qoopia open
Connect an agent:             ./qoopia agent add <name>   then   ./qoopia hook install --runtime claude_code|codex --url http://127.0.0.1:3738 --key <key>
MCP address:                  http://127.0.0.1:3738/mcp  (scripts: execute, execute_write; plain tools: add ?codemode=off)
ChatGPT and claude.ai:        ./qoopia tunnel on   — a public address https://c-….qoopia.ai, no account; off gives it back
Back to 5.0 within 30 days:   ./qoopia rollback5 <data>/memory.db <frozen 5.0 file> <new 5.0 file>
Usage counts are off; ./qoopia usage-share show prints what would be sent, ./qoopia usage-share on agrees.
${target === 'linux-x64' ? 'Linux x64 with glibc 2.34 or newer. Run as your user, not root. On a server: loginctl enable-linger $USER.\n' : ''}`);
fs.writeFileSync(path.join(dir, 'publisher-public-key.pem'), publicPem);
fs.writeFileSync(path.join(dir, 'release.json'), JSON.stringify({version: pkg.version, sha: git}));
}
function seal() {
for (const f of ['manifest.json', 'manifest.sig']) fs.rmSync(path.join(dir, f), {force: true});
const files: Record<string, string> = {};
const walk = (d: string) => { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files[path.relative(dir, f)] = sha(fs.readFileSync(f)); } };
walk(dir);
const manifest = JSON.stringify({format: 'qoopia-bundle/6', version: pkg.version, target, build_sha: git, files: Object.fromEntries(Object.entries(files).sort())});
fs.writeFileSync(path.join(dir, 'manifest.json'), manifest);
fs.writeFileSync(path.join(dir, 'manifest.sig'), signBytes(Buffer.from(manifest)));
const archive = path.join(out, `qoopia-${pkg.version}-${target}.tar.gz`);
if (Bun.spawnSync(['tar', '-czf', archive, '-C', out, `qoopia-${pkg.version}`]).exitCode !== 0) throw new Error('tar failed');
const bytes = fs.readFileSync(archive);
const digest = sha(bytes);
// `signature` (the archive) is what 6.0.0 checks; `entry_signature` (version, target and digest together) is what 6.0.1+ require.
const entry = {sha256: digest, signature: signBytes(bytes), entry_signature: signBytes(Buffer.from(releaseMessage(pkg.version, target, digest))), size: bytes.length};
fs.writeFileSync(path.join(out, `release-${target}.json`), JSON.stringify({version: pkg.version, target, ...entry}, null, 1));
console.log(JSON.stringify({target, version: pkg.version, build_sha: git, archive, bytes: bytes.length, binary: fs.statSync(path.join(dir, 'qoopia')).size, signing: fixture ? 'fixture' : 'publisher'}));
}
