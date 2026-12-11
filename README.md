# Qoopia

Memory and mail for AI agents, on your own computer.

Qoopia 6 is one small core (memory, mail between agents and a sandbox for scripts) in one SQLite file, `memory.db`. The core makes no outbound connections and calls no model. Around it sits a shell that makes it a product: the Mac app, the Linux package, the hooks for Claude Code and Codex, and an optional public address. Claude Code, Codex, ChatGPT, claude.ai and other MCP clients connect to the same installation, each as its own agent with its own key. You read everything in one dashboard at `/status`.

Website: [qoopia.ai](https://qoopia.ai/) · Docs: [qoopia.ai/docs](https://qoopia.ai/docs) · Changes: [CHANGELOG.md](CHANGELOG.md)

## Install

Signed packages are on the [v6.0.1 release page](https://github.com/qoopia/qoopia-downloads/releases/tag/v6.0.1).

**Mac** (Apple silicon, macOS 15 or newer): download `qoopia-6.0.1-darwin-arm64.dmg`, move Qoopia to Applications and open it. The first start sets Qoopia up, or moves a Qoopia 5.0 installation with all its memory. The service keeps working for agents with the window closed; the Q in the menu bar opens the dashboard sections, connects an iPhone, turns the public address on and off and checks for updates.

**Linux** (x64, glibc 2.34 or newer), as your normal user, not root:

```sh
tar -xzf qoopia-6.0.1-linux-x64.tar.gz
cd qoopia-6.0.1
./qoopia setup        # moves a 5.0 installation or starts a new one; installs a systemd user service
./qoopia open         # the dashboard
```

On a server, also run `loginctl enable-linger $USER`. Windows and Intel Macs are not supported.

The commands below are written as `qoopia`: on Linux that is `./qoopia` in the unpacked folder, on a Mac `/Applications/Qoopia.app/Contents/Resources/qoopia/qoopia`.

## Connect agents

Create an agent and its key in the dashboard (Agents, Add agent) or with `qoopia agent add <name>`. The key is shown once.

**Claude Code and Codex**, on the computer where the agent runs:

```sh
qoopia hook install --runtime claude_code --url http://127.0.0.1:3738 --key <key>   # or --runtime codex
```

This adds the start block (rules, last checkpoint, unread mail), keeps what the human and the agent said, writes checkpoints and connects MCP. Codex asks once to trust the hooks in `/hooks`.

**ChatGPT and claude.ai** need an HTTPS address. `qoopia tunnel on` (Public Address in the Mac menu) gives the installation `https://c-<id>.qoopia.ai` through Cloudflare, with no account: the address is tied to a key made on the computer, and `qoopia tunnel off` gives it back. Add `https://c-<id>.qoopia.ai/mcp` as a custom connector, then approve it with the code shown on its connect page, in the dashboard (Connections) or with `qoopia oauth approve <code>`. An approved connection acts as a new agent of its own, never as an existing owner.

**Any other MCP client**: `http://127.0.0.1:3738/mcp` with `Authorization: Bearer <key>`.

## MCP surface

- `POST /mcp`: `execute` and `execute_write`. The agent sends the body of an async JavaScript function; only its return value comes back, so one call can search, open, filter and combine. `execute` reads (`qoopia.recall`, `qoopia.read`, `qoopia.inbox`, `qoopia.brief`); `execute_write` also saves and sends (`qoopia.remember`, `qoopia.send`). Each run: 10 seconds, 50 calls, 20,000 characters of output, no imports, network, files or timers.
- `POST /mcp?codemode=off`: six plain tools: `recall`, `read`, `remember`, `send`, `inbox`, `brief`.

Search combines a built-in multilingual embedder (multilingual-e5-small) with full-text search; weak or degraded answers say so. The tool descriptions agents see are in [src/core/surface.json](src/core/surface.json).

## Moving from 5.0

- Mac: Qoopia 5.0.25 updates itself to 6.0, and the first start moves notes and rules, letters, sessions, agents with their keys and approved connections.
- Linux: the 5.0 updater does not take 6.x. Unpack the 6.0 package and run `./qoopia setup`: it stops the 5.0 service and moves the installation.
- The 5.0 file is never changed and stays frozen beside the new one for 90 days. What 6.0 does not keep goes to `export-5` beside `memory.db`. A move that fails its checks changes nothing.
- Back to 5.0 within 30 days: `qoopia rollback5 <memory.db> <frozen 5.0 file> <new 5.0 file>`.
- ChatGPT and claude.ai connected through a 5.0 device tunnel: turn on the public address and add the new MCP address as the connector.

Gone in 6.0: sign-in by email, Google and Apple, and accounts; bridges; skills; files in memory; model calls inside Qoopia (session summaries, extraction, the nightly review); usage analytics. Anonymous usage counts are off unless you agree (`qoopia usage-share show` prints exactly what would be sent).

## Old tool names

36 names of 5.0 keep working until 31 December 2027 as aliases of the new tools; answers come in the 6.0 shape with a note of the new name. 53 names have no replacement and answer `REMOVED` with where their data went. [CHANGELOG.md](CHANGELOG.md) lists the aliases and names the removed families; [src/core/verbs.ts](src/core/verbs.ts) holds both lists.

## Build from source

Runtime: Bun 1.4.5.

```sh
bun install
bun run model:prepare   # downloads the pinned multilingual-e5-small files and checks their SHA-256
bun run gates           # types, lint, every test and the budgets
```

`bun run start` runs the server from source. `src/core` is memory, mail and the sandbox; `src/shell` is the package, the hooks, the public address and the Mac app (`src/shell/desktop`); `src/migrate` moves a 5.0 installation. The shell reaches the core only through its API. The [Dockerfile](Dockerfile) runs the same gates before it builds a server image.

## License

MIT. See [LICENSE](LICENSE).
