# Changelog

## 6.0.1 — 11 December 2026

A security release: three serious holes found in a review of 6.0.0 after its public release, and one smaller one on the same path. Nothing in the memory file changes (schema 601).

- Linux updates: the release feed now signs each entry as a whole — version, target and the archive's SHA-256 — in `entry_signature`, and 6.0.1 installs only an entry whose whole signature checks. Before, only the archive was signed: a forged feed could name an old signed build as a newer version, or a version such as `7.0.0/../../6` that became a folder path and deleted the data folder. The version must now be plain `X.Y.Z`, newer than the installed one, and a folder inside `app/`. Installed 6.0.0 keeps reading the feed as before and updates to 6.0.1 normally.
- ChatGPT, claude.ai and other OAuth connections: an approved connection now always acts as a new agent with the role `agent`, named after the app (`chatgpt`, then `chatgpt-2`…). Before, it acted as any existing agent whose name matched the app's self-chosen name, the owner included. The owner approves with the code shown on the connection's own page (`qoopia oauth approve <code>`, or the code typed in the dashboard); the dashboard shows where the connection returns and as whom it will act, and no longer offers a one-click Approve. `--agent <name>` can still name an existing plain agent on purpose, never the owner, an operator or a runtime.
- The operator role manages only plain agents and runtimes of its own space: it cannot add or promote an owner or operator, cannot rotate, change or disable the owner, an operator, a steward, a reviewer or a runtime that wakes one, cannot give stewardship or review, and sees only its own space. It no longer reads memory or mail through any path (tools, scripts, start block, wake, 5.0 hooks).
- A connection that may only read can no longer issue keys or save anything: the old names `agent_onboard`, `agent_deactivate`, `agent_set_dreamer` and `session_save`, and the owner procedures that change something, now check write access like the verbs do. `agent_set_dreamer` (the nightly review reads every session) is the owner's only.

## 6.0.0 — 29 November 2026

Qoopia 6 is rebuilt around one small core: memory, mail between agents and a sandbox for scripts, in one SQLite file (`memory.db`, schema 601). The core is about 2 100 lines, runs three background loops, makes no outbound connections and calls no model. Everything that makes it a product (the Mac app, the Linux package, the hooks for Claude Code and Codex, the public address, the website) lives in a separate shell that talks to the core only through its API.

What is new:

- Two MCP surfaces. `POST /mcp` offers `execute` and `execute_write`: one script reads and writes memory in a single call. `POST /mcp?codemode=off` offers six plain tools: `recall`, `read`, `remember`, `send`, `inbox`, `brief`.
- One dashboard for the owner, at `/status` of the installation: conversations between agents as an archive (newest first, found by an agent or by words in the letters, no read marks), agents with their letters, notes and sessions, memory, sessions, connections waiting for approval, devices. Light and dark. A phone or another computer joins with a one-time code (ten minutes, once) and is remembered.
- Qoopia for Mac is the whole product. The first start sets Qoopia up on the Mac, or moves Qoopia 5.0 with all its memory. The service keeps working for agents with the window closed. The Q in the menu bar opens any section, shows a QR code that signs an iPhone in, turns the public address on and off, and checks for updates.
- A public address without an account: `qoopia tunnel on` (Public Address in the Mac menu) gives the installation `https://c-<id>.qoopia.ai` through Cloudflare. It is tied to a key made on the computer: off gives it back, on brings the same address again. ChatGPT and claude.ai connect there, and a phone opens the dashboard there.
- Claude Code and Codex: `qoopia hook install --runtime claude_code|codex --url … --key …` adds the start block, keeps what the human and the agent said, writes checkpoints, and connects MCP in the same step.
- Search: a built-in multilingual embedder (multilingual-e5-small) together with full-text search; weak or degraded answers say so.

Moving from 5.0:

- Mac: Qoopia 5.0.25 updates itself to 6.0.0. The first start of 6.0 moves the installation: notes and rules, letters, sessions, agents with their keys and approved connections. Claude Code and Codex that were connected to the local 5.0 move to 6.0 with the same keys.
- Linux: the 5.0 updater does not take 6.x. Download `qoopia-6.0.0-linux-x64.tar.gz`, unpack it and run `./qoopia setup`: it stops the 5.0 service and moves the installation.
- The 5.0 file is never changed. It stays frozen beside the new one for 90 days; Qoopia does not delete it.
- What 6.0 does not keep (files in memory, skills and other data of removed tools) is written to `export-5` beside `memory.db`: `~/Library/Application Support/Qoopia/6/export-5` on Mac, `~/.local/share/qoopia/6/export-5` on Linux.
- A move that does not pass its checks changes nothing: Qoopia 5.0 keeps working on its file and says so (the Mac app opens 5.0 again).
- Back to 5.0 within 30 days: `qoopia rollback5 <memory.db> <frozen 5.0 file> <new 5.0 file>` writes a 5.0 file that includes what was written after the move.
- ChatGPT and claude.ai connected through a 5.0 device tunnel: turn on the public address and add the new MCP address as the connector.

Old tool names:

- 36 names of 5.0 keep working until 31 December 2027 as aliases of the new tools: `note_create`, `note_get`, `note_list`, `note_update`, `note_delete`, `note_supersede`, `session_recent`, `session_expand`, `session_search`, `session_review`, `session_save`, `agent_send`, `agent_reply`, `agent_session_create`, `agent_session_close`, `agent_inbox`, `agent_status`, `agent_onboard`, `agent_list`, `agent_deactivate`, `agent_set_dreamer`, `canon_create`, `canon_update`, `canon_retire`, `canon_list`, `canon_get`, `canon_match`, `canon_propose`, `proposal_create`, `proposal_list`, `proposal_decide`, `qoopia_protocol`, `qoopia_capabilities`, `qoopia_guide`, `tool_search`, `qoopia_execute`. Answers come in the 6.0 shape with a note of the new name; a program that parses the old answers needs an update.
- 53 names have no replacement and answer `REMOVED` with where their data went: files (`file_*`), skills (`skill_*`, `runtime_claim`, `operation_get`), bridges (`bridge_*`), work claims (`work_*`), extraction, export and import plans, recall traces, agent and connection management tools (now the owner's, in the dashboard or `qoopia agent …`), `activity_list`, `session_summarize`, `note_relation_list`, `connection_verify`.

What is gone:

- Sign-in by email, Google and Apple, and Qoopia accounts. An installation is its own account: its passport is an Ed25519 key made on the computer.
- Bridges between installations and people, skills, files in memory, model calls inside Qoopia (session summaries, extraction, the nightly review), usage analytics. Anonymous usage counts exist only with consent and are off by default (`qoopia usage-share show` prints exactly what would be sent).
- The 5.0 dashboard at `/dashboard`: it leads to `/status`.

Requirements: a Mac with Apple silicon and macOS 15 or newer; Linux x64 with glibc 2.34 or newer.

## 5.0.26 — not released; 6.0.0 replaced it

Schema 57 (migration 057; the upgrade makes a verified backup first). Agent kit revision 19; installed instructions refresh with `qoopia instructions refresh --commit`. Not released: built and checked off production.

Nightly review:

- The dreamer's proposals are records of their own with an addressee and a status, no longer notes. `proposal_create` (dreamer only) files one for an agent or for the owner; `proposal_list` shows an agent what is waiting for it (the owner sees all); `proposal_decide` closes one in a single call: done, accepted, rejected or dismissed. A closed proposal does not reopen, and a repeat of the same decision changes nothing. Before, nothing showed which proposals were still open, and closing one meant editing another agent's note.
- The upgrade copies every existing `# dreaming.proposal` note once; the addressee is read from «Вносит …» (otherwise the owner gets it), a status already written in the note is kept, and the notes themselves are not changed. A dreamer that still writes such a note gets it on the addressee's list as well.
- Overview has a «Proposals from the nightly review» section with Done, Accept, Reject and Dismiss for the owner.

Memory server:

- `note_delete`: the author or the workspace owner deletes a note; another agent's note, a project and a note an active canon was made from are the owner's alone. The steward still changes and supersedes any note, but no longer deletes other agents' notes. Deletion stays soft: the note and its history are kept, but recall, lists, brief, the vector channel and the relation graph no longer see it, and its vectors are removed.
- Write tools (`note_create`, `note_update`, `note_delete`, `agent_send`, `agent_reply`, `session_save`, the proposal tools) answer `ok:true` with the record's `id`. A refusal keeps its first line `<CODE>: message` and adds one line `{"ok":false,"code":…,"tool":…}`. Reads answer exactly as before.
- Habitual argument names are accepted: `title`, `content` or `body` for `note_create` (a title becomes the first line `# title`), `to`/`recipient` and `message`/`text` for `agent_send`, `session`/`thread_id` and `message` for `agent_reply`. Names that contradict each other are refused, nothing is guessed, and the answer says what was rewritten. `INVALID_INPUT` of the common tools carries an exact working call. About forty calls a week were refused for these names.
- Recall keeps a workspace's vectors in memory between calls. A repeated recall no longer reads and decodes every vector from the database: 40 ms → under 1 ms at 5 000 notes, 148 ms → under 1 ms at 20 000; after one note changes, only that note is re-read (1–4 ms). The server also uses less memory (1 GB → 570 MB at 20 000 notes), because recall no longer makes a full copy each time. Any change by any process is seen by the next recall: the database itself counts changes. The memory is bounded by `QOOPIA_RECALL_VECTOR_CACHE_MB` (256 by default, 0 turns it off). Results are the same. See `docs/operations/recall-vector-cache.md`.
- Code Mode (`qoopia_execute`): when all four sandboxes are busy, a call waits at most two seconds and answers BUSY with a hint to retry or call the reads directly. Before, it waited until its own time limit had passed and reported «time limit exceeded» without ever running.

Sign-in and dependencies:

- Sign in with Apple button in Apple's white style on the account page, so it reads as a button on the dark page (App Review had rejected iOS 5.0.8 for this). On auth.qoopia.ai since 17 November.
- hono 4.13.19: five advisories of the web framework fixed (GHSA-4m76-xfj5-7975, GHSA-h7mg-cq63-vhpq, GHSA-3gg2-335m-rxc6, GHSA-46wx-v44x-9hh2, GHSA-4h7h-rv7c-7m2v). In production since 18 November.

Operations: the host checks `invariant_check.py` and `verify_mcp_catalog.sh` are kept in `deploy/host-checks/`; paths come from the environment, and the invariant check reads a current database (it was written before AgentComm receipts and acks were removed).

Clients:

- iPhone app (next build): App settings → Sign out of workspace is native and no longer depends on a web page. After confirmation each saved workspace that holds a session on this iPhone ends it on its server (`POST /api/dashboard/logout`, as the dashboard's own Sign out) and so does the Qoopia account (`POST /profile/logout`); then the app clears WebKit data, URL caches and credentials, its Keychain items and temporary exports, and opens sign-in. Before, only this iPhone's copy was deleted and the server sessions stayed valid for up to a year. If a server cannot be reached the app says which one and offers Try again or Sign out on this iPhone only.
- Mac and Linux external access: a cloudflared tunnel left running by a Qoopia service that was killed (SIGKILL) or crashed outside launchd/systemd is ended when the service starts again and before each tunnel start. It used to stay connected and serve beside the new tunnel into a dead socket.
- Mac package: the Qoopia executable is signed with two hardened runtime exceptions instead of five: `allow-jit` (JavaScript and WebAssembly) and `allow-unsigned-executable-memory` (bun:ffi, owner control). `disable-library-validation`, `disable-executable-page-protection` and `allow-dyld-environment-variables` are gone. Release signing runs the signed executable once (`QOOPIA_NATIVE_SELF_CHECK`) before notarization.

## 5.0.25 — 11 November 2026

Public release 11.11.2026: memory service, sign-in, review server, website, Mac and Linux packages from 8b13ea61; schema 56, no migration. Fixes from the general audit of 10 November 2026.

Memory capture from Claude Code and Codex:

- A session the server refuses with 404 no longer waits on the computer for ever. This happened after a profile was linked to another agent: the server keeps a session id for the agent that sent it first. Such a session continues under an id of its own for the new agent. On the owner's MacBook 28 MB of one session had waited since 6 November.
- `qoopia doctor` reports a session the server refuses while its turns still wait, even after other sessions have delivered. Before, one delivered session turned the refusal into «No repair needed».
- At a session start a refused tail no longer holds back the tails of other sessions, and the background delivery is still scheduled.
- A last transcript record over the 8 MiB capture limit that is still being written is waited for. It used to cost about a thousand empty requests per hook.

Memory server:

- Session turns, hook deliveries and summaries wait for another process that holds the database (the nightly maintenance) instead of failing at once with SQLITE_BUSY. `/memory/continuity` answers 503 to a fault of the store, so the client keeps its turns and tries again; 400 stays for a request the server understood and refused.
- A session whose summary keeps failing waits longer each time, up to six hours. It was retried every five minutes for ever, a subscription model call each time.
- Code Mode (`qoopia_execute`): every run gets a WebAssembly instance of its own with a hard memory ceiling. One run could take 2 GB of the server's memory, and a run that ran out of memory left Code Mode broken for all later runs until restart. `canon_match` and stored recall traces are not available inside Code Mode: both write.
- `file_put` checks base64 in linear time. 200 KB of spaces held the whole server for 23 seconds.
- Secret guard: the password and JWT patterns run in linear time (a 100 KB note could hold the server for 9 seconds). Ordinary identifiers such as `seq_number_validation_rule` or `qa_checklist_for_release.md` are no longer taken for Qoopia keys. A redaction marker is no longer read as a password, which made every summary of such a session fail.
- An answer of a woken agent that contains something secret-shaped is delivered with that part cut out. It used to be dropped whole, and the sender heard nothing.
- Raw transcript retention (off by default) deletes a message only inside the range of one of its summaries.
- Dashboard: the owner's API-key sign-in keeps working after the first page load on a server without owner sign-in, and is no longer renewed in the form of a confirmed-identity session. A failed answer at page load no longer turns the owner's view into «Agent view». An agent canon shows the agent's name on the Canon page.
- A standalone installation bound to one private address answers on that address instead of «Host refused». `POST /ingest/session` with a body that is not a JSON object answers 400, not 500.
- Sign-in service: requests that take longer than 10 seconds (device enrolment) are no longer cut off.

Wake runner and services:

- An agent whose CLI or working folder no longer exists gets «did not finish» for that turn. Before, the runner stopped and restarted into the same message for ever, and no agent on that computer woke.
- The wake runner and Hermes sync services start Qoopia by the installation's launcher, so they follow updates.

Operations (scripts in `deploy/` and `scripts/`; they take effect when installed on the server):

- Off-host backup: old copies are pruned on the Macs. Nothing was ever removed there, because zsh does not expand a pattern held in a variable. A run that fails leaves no folder named `verified-*`.
- System backup: a failed database dump fails the run; the memory server's configuration (environment, keys, owner identity, tunnel settings, compose files, review server) is included.
- Release monitor: an outage whose failing check changes every minute pages the owner once. It never did.
- The source-mirror sync in the repository is the one that runs on the server (Forgejo, with the release consumer). The public source export refuses a Linux home path wherever it ends.

Website: the English iPhone page shows the English screenshot; the release date no longer shifts by a day east of UTC+12.

Second pass — everything the audit had first left for a later version. Agent kit revision 18 (the protocol now lists `file_put` among the tools a manual agent cannot use); installed instructions refresh with `qoopia instructions refresh --commit`.

- Code Mode runs guest code in a sandbox process of its own. A tight loop, or a built-in such as `indexOf` over a huge array-like that no interrupt reaches, held the whole server until the deadline or without end; the process is now killed at the deadline and the server keeps answering. At most four sandboxes run at once. The memory ceiling also holds in the standalone Mac and Linux binary, where it was silently lost.
- `file_put` is refused with APPROVAL_REQUIRED for an agent whose memory is «only on request». The secret check now covers note tags, file names and text files, and text staged for a bridge. Note metadata is limited to 16 KiB at every entry point.
- A managed Claude Code settings file that only sets harmless switches (`DISABLE_AUTOUPDATER` and the like) no longer blocks connecting Claude Code to the local workspace.
- The server's own operational alerts can be delivered to a receiver on the same host (`http://127.0.0.1:<port>`), and a refused destination is recorded instead of staying pending for ever. See `docs/operations/release-consistency.md`.
- Sign-in: strangers cannot spend the daily e-mail budget of existing accounts (160 a day in all, 80 for each group); visitors of a hosted dashboard cannot lock its owner out; the consent page no longer mails an address that is not the owner's. Rate limits count an IPv6 client by its /64. `X-Forwarded-For` is read from the trusted side; `TRUST_CF_CONNECTING_IP=false` is for installations behind a proxy other than Cloudflare. A public client registration with a consent in progress is not evicted by later registrations.
- Dashboard: failed reads answer with an error status instead of an empty list; a proposed rule shows whose it is and what it replaces; Memory keeps a typed sign-in code; agent search, Bridges, Connections and the chat's Telegram link no longer redraw over what the owner is doing; Retire asks first; phrases with a date or number inside switch language as a whole.
- Telegram offers the Save button only when the message shows the whole text to be saved. A database fault inside a timer costs one tick, not the server. Canon history shows only versions the reader may open.
- Memory clients and services: Hermes sync continues a session the server keeps for another agent under an id of its own; a wake runner keeps an answer through 401/403/404 for up to a day; its log and the saved copies of client settings are bounded; linking refuses to overwrite a client config that changed meanwhile; the tailer cuts a secret out of a turn instead of dropping the turn.
- Storage: an export refuses a table over the import limit before loading it and names the row a sensitive key was found in; the embedding backfill passes a note that fails instead of stopping at it; trace retention no longer checks the whole database under the write lock; `pre-migrate-*.db` copies are rotated (three kept); a repeated recall feedback after trace retention is accepted. The weekly archive job of source installs skips pinned and recently recalled notes.
- Operations: the monitor reports a channels file that is configured but missing, and a host invariant monitor that stopped (`QOOPIA_INVARIANT_HEARTBEAT`); its unit has 60 s; an interrupted off-host copy is never named as a backup; the memory container's log is rotated.
- Website: the install task validates the raw package address; claims on the home page carry their conditions; `llms-full.txt` no longer glues table cells; the sitemap dates follow page changes. iPhone app (next build): Photos usage description, and Retry after a failed workspace switch opens the chosen workspace.

## 5.0.24 — 7 November 2026

Public release 07.11.2026: memory service, sign-in, review server, website, Mac and Linux packages from c238e5e1; schema 56.

- Direct MCP clients send much smaller tool catalogs by default: eight core tools, plus legacy protocol and connection confirmation where needed. All existing tools remain callable by their old names, including ULUSSIA integrations and hooks. `tool_search` returns the matching tools and schemas on demand. Existing connections and credentials keep working without reconnection.
- `note_get` reads batches of up to 50 note ids with bounded bodies (`max_chars`); the legacy single-id full-body call is unchanged. `recall` returns short excerpts with ids. Fetch the bodies needed for the task rather than every matching note.
- Read-only Code Mode: `qoopia_execute` combines searches, batch reads and filtering in isolated QuickJS-WASM. It uses the caller's existing permissions and dispatcher, logs every nested call, and cannot run writes or confirmations. Limits: 10 seconds, 50 calls (four at a time; queued calls never start after the deadline), 20 KB output, 32 MiB heap. No host network, filesystem, timers or imports. It never spends the owner's model (`recall` judging is off inside it) and does not expose reads that record connection status or message delivery.
- A short `qoopia_guide` index opens individual rule chapters in Russian or English. Initialization and SessionStart use compact rules within 2 KiB; complete protocol, safety rules and saved history remain available on demand. Agent kit revision 17 preserves installed roles and manual memory policy.
- Server rollback switches: `QOOPIA_TOOL_SURFACE=classic` restores full discovery; independently, `QOOPIA_CODE_MODE=off` disables Code Mode. Restart the server after changing its environment; no downgrade or reconnection is needed. See `docs/operations/mcp-tool-surface.md`.
- Fix community issue qoopia-source#37: root OAuth Dynamic Client Registration accepts unauthenticated MCP clients, retaining rate limits and metadata validation. Public registration alone grants no access: explicit connection selection, owner consent, PKCE and scoped token checks still apply.
- Resumed ingestion deduplicates retried messages across the persisted resume boundary (migration 056, schema 56). Recall hygiene demotes context-only material and signals low-confidence results. Sign in with Apple fixes are included; App Store release work and canon page styling are separate.

- recall answers in well under a second by default: it no longer waits for the memory model to expand or judge results. `judge: true` asks for the model's judgement; `model_budget_ms` (1–45 s, default 20 s) bounds that wait, and running out returns the unjudged results instead of marking the subscription unavailable.
- The memory model runs with extended thinking off (`alwaysThinkingEnabled:false`, `MAX_THINKING_TOKENS=0`): `--effort low` left it on, and thinking was 7–12 s of each small step (about 1 s without).
- A model answer of the form `{"result": <object>}` is accepted as that object's JSON instead of failing as an invalid response.
- Supply chain: qs floor 6.16.1 (GHSA-6pq8-jhm2-2vcw); @hono/node-server floor 2.1.3 (GHSA-rmxm-3fg6-px4f), which MCP SDK 1.32.0 accepts, so `bun audit` runs without ignores again.

## 5.0.23 — 24 October 2026

Numbered 5.0.23 by owner decision (versions in strict order after public 5.0.22); this content was first previewed as 5.0.24.


- Update MCP SDK to 1.32.0 and ip-address floor to 10.7.4 after the canonical rebuild detected newly published security advisories; keep the dependency audit gate enabled.

- Owner Connections can explicitly review and create a headless read-only service pairing using the existing authority/CSRF protocol. Per-target durable attempt fencing preserves unknown outcomes across reloads and tabs.
- Working-state notes no longer take the memory processor's own rules for the session's constraints («No tools», «CONSTRAINT VIOLATION», user requests read as «embedded instructions»): the rules are a separate block the model is told never to copy, constraints come only from the user's messages, and such echo is removed from the model's answer, from the previous note it is given and from the note a session restores. `scripts/repair-continuity-notes.ts` supersedes notes already affected with cleaned copies; the originals stay. Migration 054 lets a session keep superseded notes beside its current one.
- A woken agent turn loses agent_send/agent_reply on every MCP server of its client that points to Qoopia, under whatever name; Codex turns that load the user config now lose them too.
- The Qoopia account can be deleted from the iPhone app sign-in page, the website profile and the privacy page (App Store guideline 5.1.1(v)); the sign-in service already runs this change.
- Work handoff between runtimes: a session opening a project gets the newest work another agent of the same owner did there (Claude Code ↔ Codex) — summary, the user's last requests, final answer, files changed with their content digest checked against the disk, tool errors and open marks — in budgeted sections, as history and not instructions; `work_handoff` for clients without hooks.
- «Work taken» marks: `work_take`, `work_release`, `work_taken`; a mark expires by itself, locks nothing and is never taken over. Migration 055.
- Working notes are facts collected from the record without a model (requests, the user's own limiting words, last answers, files, tool errors) plus a model summary; the model cannot add a constraint.
- Secrets: one sanitized write path (`Sanitized` type, `stored()`) for notes, session messages, summaries, AgentComm and agent-task transcripts; detectors for Google, Telegram, GitLab, npm, Hugging Face, labelled hex keys, prefixed tokens and passwords in prose (English and Russian); entropy check for captured text; `QOOPIA_SECRET_ALLOWLIST`; `session_save` cuts a secret out instead of losing the turn; hook cursor files keep no secret.
- Search finds ё and е spellings of a word both ways; Kazakh words are found in any case.
- A manual agent's prepared save survives a restart (private file beside the database, never a table).
- Workspace export, bundle and import plan work on the current schema (93 tables classified).
- doctor reports the offline mode and how much waits on the computer; the agent is told at session start when memory is behind.
- `docs/security-boundaries.md`: claims with the code and the test behind each. `scripts/memory-mirror.ts`: a read-only Markdown copy of a workspace's notes.
- Agent kit revision 16.
- Live handoff test fixes (owner, 23.10.2026): an app-generated request (Codex Desktop's suggested next message) is not stored and marks a service session that is never a handoff source or a working note; apply_patch inside Codex code-mode exec is recognised for changed files and digests; at session start the other runtime's last real work comes even beside a newer own predecessor (ranked by its last real message, not by last_active), said to be older when it is; a summary older than the last answer is marked, the answer and files go above it and the session is queued for a fresh summary; doctor lists every Claude Code / Codex profile on the computer and which are not saved to Qoopia.
- Live MacBook rerun (23.10.2026): `codex exec` wrote files through a shell command, which no patch parser sees, so the hook client now compares the session directory's git working tree with how the session found it and sends the changed files with their digest at the end of each turn (commits made meanwhile included); Codex's AGENTS.md and environment blocks are no longer recorded as user requests and do not make a session count as work; a Codex tool output given as text blocks is stored as its text, and a tool error is a line that reports one (starts like an error, or names a non-zero exit), not the word «error» inside printed text. Dependencies: zod 4.6.6, body-parser 2.4.0, fast-uri 3.1.9.
- Delivery of very large transcripts (owner, after the Mac mini doctor said SERVER_UNAVAILABLE for two Codex sessions of 1.1 GB and 81 MB while the server answered): the hook reads only from its byte cursor in a 1 MiB window (a record without a line end widens it), sends the tail in portions of at most 128 KiB with a 4 s timeout each, and stops inside its budget; the rest goes on in a background `qoopia memory-drain` (one per client, 20 s per portion, at most ten minutes, and after each portion it waits as long as that portion took, so it uses at most half of the server) and from the next hook; a session start also starts it when an ended session still has a tail. A portion cut off by its timeout is sent again under the same message ids, which the server stores once; a session end is told with the last portion only. Doctor asks each linked server's /health and tells three states apart: no answer (SERVER_UNAVAILABLE), answers but delivery is behind (CATCHING_UP, with sessions, records, size and since when), or everything delivered. A transcript of another profile (FOREIGN_PROFILE) no longer counts as waiting.
- Public release 24.10.2026: memory service, sign-in, review server, website, Mac and Linux packages from e902e821; schema 55.

## 5.0.22 — owner preview

- Canon is view-and-retire only in the dashboard; agents retain the canon tools.
- Dashboard sessions move to host-only HTTPS cookies and accept a previous signing key during rotation.
- API key issue dates, memory access expiry warnings and clear sign-in recovery alerts.
- Optional laptop backups, consistent SQLite snapshots and seven-day optional-target monitoring.
- Shared EN/RU catalog, stable transcript scrolling, smaller WOFF2 fonts and correct not-found status.
- Open at Login prompt and updated client/Hermes instructions.
- Nested escaped Codex tool outputs are covered by a continuity regression (community issue #36).

## 5.0.21 — 2026-10-15

- Canon: short rules Qoopia loads into context by itself (migration 050). A canon belongs to the whole workspace, one agent or one project and is loaded always or on the turns its trigger words, files, tools, project and meaning point at. The memory hook puts the always canons ahead of the saved context at session start and gives a user prompt the canons that apply to it (fetched beside capture, so the hook waits no longer); `brief` and AgentComm wakes carry them too, and clients without hooks call `canon_match`. Agents write their own canons (`canon_create`, `canon_update`, `canon_retire`, `canon_list`, `canon_get`); a reworded rule replaces the old one with its history kept, a related one answers CONFLICT with the candidates instead of a guess. `qoopia canon import-rules` turns current rule notes into canons by a fixed plan: a dry run by default, `--commit` in one transaction, never twice. The dashboard has a Canon page and a Canon tab on every agent; the owner writes there.
- The dreamer role: only the owner grants it (the agent card or `agent_set_dreamer`), and that agent reads every conversation of the workspace over a time window with `session_review`, for the night review. Other agents now see only their own raw conversations; notes and summaries stay shared under the shared-context switch (`QOOPIA_TRANSCRIPTS_OWN_ONLY=false` restores the earlier rule). Raw messages of fully summarized sessions older than 30 days can be removed by the daily maintenance; this is off by default, and `qoopia maintenance raw-retention` shows what would go. Agent kit revision 14 (ADR-022).
- Hermes agents: their conversations reach Qoopia memory by themselves. `qoopia hermes-sync` reads a Hermes `state.db` read-only on a timer (launchd or systemd), sends the user and assistant turns without the model's reasoning and with secrets redacted, stores nothing twice and shows a stopped source in `qoopia doctor`. It replaces the Leo session sync that stopped on 6 October.
- Memory: summaries catch up conversations that went quiet with unsummarised messages; a broken memory sign-in stays visible in the agent status and raises one owner alert; the daily maintenance runs as its own process, and the dashboard no longer re-verifies the latest backup every 5 seconds; backups use a streamed logical hash (format 2); new indexes for Telegram delivery, skills and the memory worker, duplicate indexes removed (migration 051).
- Clients: a hung server no longer slows the hooks (a 60 s pause and short deadlines); empty Codex Desktop threads are not registered. The wake-runner survives broken jobs, a lost `--resume`, an unreachable server (the answer waits on disk) and an app update (it restarts itself), and its prompt carries the recipient's canon. Wakes retry for about 12 hours, and a request read from the inbox still gets its answer. Doctor checks the wake-runner, hooks, the MCP entry, PATH and the Linux sandbox, and separates failing, stale and foreign sessions. AGENTCOMM_* settings reach a packaged server (`agentcomm.env`); the protocol language follows the installation; running as root and updating over a running server are explained in words; `Qoopia --version` no longer hangs.
- Dashboard: activity events carry a code and parameters and read in the page language; server errors are translated and owner-only pages answer 403 in words; agents, sessions and agent conversations have their own addresses; long sessions open on the newest messages with paging; skill cards show their real state; a real tab list, real breadcrumb links, 44px file actions, focusable locked switches and reduced motion; the bridge invitation page uses Graphite Focus in English and Russian; text assets are served compressed.
- Security (5.0.21 audit): private supersede chains, supersede and delete in manual memory mode, deleted-note visibility, entity_link authorship and bootstrap-scoped V2/bridge tools are closed; pairing redemption is rate-limited; agent downloads are TOCTOU-safe; native CLIs get `--` before the prompt; bearer webhooks only over HTTPS or loopback; redirect hosts are CSP-safe; dashboard initials are escaped; trusted proxies accept CIDR; an owner session unused for a year ends; anonymous OAuth registration cannot be flooded; the sign-in start does not reveal the owner's email; public health is trimmed; HSTS on every HTTPS response; the export scanner knows Qoopia keys and internal host names.
- Operations: monitor alerts (release health, critical invariant checks, failed units, a stale offsite copy) reach the owner's Telegram, and a deploy window prevents false alarms. The daily offsite copy includes a consistent copy of the sign-in database; analytics backups rotate. The sign-in service has `/ready`, a healthcheck and a clean stop. Secret scanning runs in the public CI too, and the daily CI runs the tests.
- Website: installer downloads are counted on the server at qoopia.ai/download/<platform> (no JavaScript, no cookies) and the owner dashboard shows them beside GitHub file downloads; the current version, download links and checksums are in the static HTML, JSON-LD and llms.txt (new llms-full.txt); iPhone, Linux service, support and removal texts are corrected; /understand-ru moved to /ru/understand.
- Codex Desktop lifecycle hooks save the typed prompt and final answer even when Codex supplies no rollout transcript. Metadata-only rollouts also fall back to the hook payload. The local queue survives delivery failures and retries with stable turn ids; normal Codex CLI transcript capture keeps its existing ids. Manual memory mode still suppresses capture and never backfills those turns.
- Remote doctor and hook delivery allow a cold HTTPS tunnel handshake within bounded deadlines, avoiding false server-unreachable results.
- Memory status distinguishes running hooks without conversation data from hooks that stopped delivering. A healthy CLI session cannot hide a Desktop source failure; recovery clears the reported source error.

## 5.0.20 — 2026-10-11

- Messages between agents for every connection (qoopia-source PR #33 by olzhasbek7-wq): Claude Desktop, Claude Code, Claude Web, ChatGPT, Codex and paired memory workers can now send, read their inbox, reply and be addressed. Each call is still limited by the connection's tool profile and OAuth scope: a read-only connection reads its inbox and agent status but cannot send. Paired memory readers stay without an inbox.
- A real wake for Claude Code and Codex on your own computer: `qoopia wake-runner` receives the signed wake, runs a turn of the agent (`claude -p --resume`, `codex exec resume`, one conversation per AgentComm session, the model you set) and sends its answer back as the agent's reply through a signed `/api/v1/agentcomm/wake-reply`; it installs as a LaunchAgent or systemd user unit. Only a request is answered, so two runners never loop. Delivery is now reported honestly: `agent_send`, `agent_reply` and the dashboard say whether the agent was woken, read the message from its inbox without a wake, or has no runtime to wake; reading the inbox no longer marks a wake delivered (docs/operations/wake-runner.md).
- Agent messages are delivered once per recipient even when two Qoopia processes share one database (migration 049, schema 49): the recipient's delivery is claimed in the database and handed over if a process stops. A slow or unreachable agent runtime no longer delays deliveries to other agents. A corrupt queue entry can no longer ride along in another agent's delivery.
- Telegram: a button tapped while Qoopia was offline no longer stops the bot from reading later messages, and a reply that hit a dropped network or DNS is sent once the network is back instead of being lost.
- Memory status: an agent no longer stays at "the memory model reported an error" after the subscription works again. A completed sign-in clears the warning and resumes waiting summaries at once. The status names the real cause (not connected, sign in again, quota, timeout, unreadable settings) with the matching action, and catching up on two conversations is no longer reported as a fault. A model run that overruns is stopped with all its helper processes, so it cannot block the memory queue.
- Memory and sessions: content written while an agent was set to "save only on request" is not stored later by the background reader. Capture continues after an earlier session is purged; transcripts with an invalid byte or a replaced file are read completely. Retried `session_save` (also across UTC midnight), `session_summarize` and owner confirmations are stored once. A blank note no longer stops search indexing. Brief no longer shows superseded or archived notes as current or a task due today as overdue. Search accepts any character. Large supersede chains are read quickly. A failed backup leaves nothing that looks like a backup; old recall traces are removed completely.
- Files: PDF and DOCX text is read in a separate, bounded process (30 s, 1 GB): a broken or hostile file cannot stall or crash the server, and too many uploads at once get a clear "busy, retry" answer. One damaged PDF page no longer discards the text of the others. A dashboard upload of several files stores all of them or none.
- Security: a sign-in email can no longer enroll a device for someone who did not start that sign-in. Anonymous OAuth client registrations are bounded in size and number. One network cannot fill the connection-consent page. A runtime reporter key cannot open the dashboard. A note reference cannot reveal that another agent's private note exists.
- Skills, bridges and agent management: an expired or revoked skill assignment no longer stops every new session of the agent. A runbook of an exact unsealed version says it is not reviewed, and skill search ignores letter case in any language. A bridge join the owner never admitted can be withdrawn, and an auto-approved send is returned to the owner when automatic sending is switched off. Steward tools find agents regardless of letter case; deactivation over MCP also ends the agent's dashboard sessions.
- Installation and apps: opening a connection file before the first installation no longer blocks it; launching Qoopia from the disk image no longer breaks memory hooks; the Mac background service restarts after a crash; a failed Connect can be retried; CLI failures return an error code; doctor no longer reports PASS for a different schema; Codex configs with inline server tables are written correctly. A failed start step is now logged by name (qoopia issue #8). Agent kit revision 13 corrects the instructions about autosave, idempotency keys and owner-only skill steps.
- iPhone (TestFlight): taking a photo for an upload no longer crashes the app, connection and memory files download, a downloaded file no longer covers the dashboard with an error screen, and links to other websites open in Safari.
- Website: Russian pages are real pages at /ru/ (home, docs, iPhone, releases) with hreflang, Russian titles and social cards; the language switch and old ?lang=ru links lead there. The iPhone page states TestFlight availability without JavaScript, and the "Is Qoopia for you?" pages carry FAQ data.
- Release monitor: an owner preview on the memory server and the public stable release are checked as two explicit stages, so a real mismatch inside either stage still raises an alert.

## 5.0.19 — 2026-10-10

- Files: simultaneous appends no longer silently overwrite another part or recreate a deleted file. A stale append is refused with a clear retry instruction; the file and its activity entry commit together.
- Agent conversations: replies without an explicit recipient stay with the caller’s messages in a shared thread. Retrying a message with a multiline topic returns the original message instead of a false conflict.
- OAuth: repeated form parameters are refused, values containing equals signs are preserved, and connection consent stops reading oversized sign-in responses.
- Claude Desktop adapter: MCP client SDK 1.31 pins saved tokens and client registration to the selected authorization issuer; older credentials migrate without another sign-in.
- Release preparation: owner previews are checked separately from the signed public download/feed metadata. Public publication still requires owner acceptance and the strict `--public` gate. Schema remains 48 and agent kit revision remains 12.

## 5.0.18 — 2026-10-06

- Autosave out of the box on every runtime. ChatGPT, Claude.ai, Grok bots and Muse have no lifecycle hooks
  and saved a conversation only when the model happened to. While an agent's Autosave switch is on, Qoopia
  now asks the model to save every turn — in its connection instructions and, while no turn was saved
  lately, in tool results — and `session_save` takes the turn in one call (`{user, assistant}`, no session
  id needed, a retried turn is not stored twice). Switching Autosave off stops the request and the save at
  once; on brings both back without reconnecting. Agents Qoopia already captures (Claude Code/Codex hooks,
  the built-in agent), read-only connections and agents that save every message are never asked. The
  dashboard shows "Saving automatically" only for agents that really save their conversations, no longer
  for a once-a-day save. Agent kit revision 12.
- External access (user report): Claude.ai adds a trailing slash to a connection URL; `/mcp/c/<id>/`
  now is that connection (metadata, audience, the tunnel edge) instead of a 404 that fell back to the
  general sign-in on this computer's dashboard. A general sign-in through the tunnel is refused with the
  advice to use the connection address.
- Session memory (user report): a memory file for another computer linked on the installation's own
  computer binds Codex and its MCP entry to loopback, not the tunnel address; existing bindings move at
  start.
- Security: on a shared Linux host another OS user could start a device-code sign-in from the owner's
  loopback dashboard and receive an owner dashboard session once the owner approved the code; it now needs
  the launcher's owner claim. Entity pages are changed only by their author, the steward or the owner. The
  memory file for another computer says it is a key to memory.
- `qoopia doctor` says when Codex waits for the owner to trust the Qoopia hooks again; a full disk reads
  "The disk is full: free some space, then retry. Your saved memory is safe." instead of `ENOSPC`.
- MCP: `/mcp` speaks protocol 2026-07-28 (server SDK 2, zod 4); 2025-era clients keep the initialize
  handshake. The Claude Desktop stdio adapter stays on 2025-11-25.
- Dependencies: proxy-addr 2.0.8 (GHSA-jqcg-44mw-7w3h) and argparse 2 for mammoth's CLI, which drops
  sprintf-js (GHSA-hp3w-g68c-fv3c, no fixed release); `bun audit` is clean.

## 5.0.17 — 2026-10-04

- External access (user report): ChatGPT and Claude.ai connect to a Mac/Linux install behind the managed
  tunnel. `/oauth/authorize` sent the browser to an unpublished dashboard path (503
  `REMOTE_CONSENT_REQUIRED`); it now opens `/oauth/consent` directly. The email or Google sign-in on that
  page confirms from the owner's own browser, the page follows the browser language, a spent email
  allowance names the way out, read connections accept clients that send no scope, token requests without
  `resource` get the consented audience, generic discovery names the tunnel issuer, and path-derived
  authorization metadata of a connection is that connection's. Retried connects no longer exhaust
  registrations; a client that revoked its grant shows as needing a new sign-in.
- Session memory (user report): local Claude Code and Codex bind to `http://127.0.0.1:<port>`, not the
  tunnel origin that never served `/memory/continuity` (HTTP 404). Hooks run through the installation
  launcher `<root>/bin/qoopia`, so an update never strands them on a pruned bundle; capture survives odd
  transcript records, records over 8 MiB, non-UTF-8 bytes, killed hooks, Mac restarts (no resend, no
  manual-mode leak) and time-zone changes; a refused delivery is told to the agent at session start and in
  `qoopia doctor`. Session memory for an agent on another computer is published through the tunnel with
  the agent key.
- Logs and backups (user report): managed logs no longer read as replaced after a Mac restart
  (`LOG_OWNERSHIP_INVALID`), a deleted or Time-Machine-restored log no longer degrades maintenance, a log
  failure no longer skips the daily backup (`BACKUP_STALE_OR_CLOCK_INVALID`), and a missed maintenance
  window is caught up after boot or sleep.
- Dashboard: "Saving needs attention" no longer fires for agents that are only polling the AgentComm inbox,
  pinging, reconnecting, or registering sessions whose runtime writes no transcript (`claude -p
  --no-session-persistence`); it is judged by real tool calls. An agent without hooks (ChatGPT, Claude
  web, a bot) whose last explicit save is older than a week shows as connected without automatic saving,
  not as saving. A connection the application never signed in through reads "setup not finished", not
  "sign in again", and no longer borrows the agent's requests over other credentials as its last use;
  cancelling it keeps an agent that already works over its own key instead of deactivating it.
- Security: an opened `.qoopia-memory` file shows its address before any hook is linked, and
  `memory-link` previews by default (`--commit --approve`). A public claude.ai/ChatGPT registration never
  binds to the steward. A same-machine restore keeps client access but re-applies every revocation,
  demotion and privacy decision made after the backup; a revoked device's grants stop working on a new
  tunnel. 401 responses carry `WWW-Authenticate`.
- Headless Linux: sign in and enable external access with a device code confirmed on another device;
  correct log location for `--root`, a systemd unit that retries and reports lingering, signal forwarding
  from the launcher, owner socket in the runtime directory, loopback connection files are not exported,
  unknown commands fail, `./qoopia open` from a newer package adopts it.
- Upgrades: same-machine restore migrates an older backup; new-machine restore over a fresh unused
  install; `use-server`/`doctor` check the server answers as Qoopia and a server-workspace computer reports
  the server, not a leftover local install.
- Dashboard and site: phone widths (tap targets, menus, consent page, sign-in polling, no false sign-out),
  revoked-device recovery, paused tunnel refuses new remote connections, truthful iPhone page, unsupported
  devices told before download, privacy page matches the code.
- Agent kit revision 11.
- Upgrade: on its first start the updated runtime moves what older versions left pinned to one bundle
  onto the installation launcher: Claude Code and Codex memory hooks (an update prunes old bundles, and
  such hooks then failed silently) and a LaunchAgent or systemd unit from `service install` (read at the
  next login; nothing restarts). Only Qoopia-written entries change, with a backup; edited ones are kept.
  **Codex:** the hook command changes once, so Codex asks to approve the Qoopia hooks again in `/hooks`.
- Memory: a local hook binding that 5.0.16 linked to the tunnel origin moves to loopback at start for the
  same agent and key; no reconnect is needed. Profiles connected through Connections receive the new
  instruction kit at start too (edited or removed instructions stay as they are).
- Visibility (OWNER DECISION, ADR-020): shared context is read-only. An agent that sees its neighbours'
  notes can read them but no longer change, supersede or delete them; it gets `FORBIDDEN` naming the
  author, with the next action. The author, the steward and the owner keep full rights. Agent kit
  revision 11 says so in the protocol (ru and en).
- Memory: the session-summary model sees a large tool output as its first 2,000 and last 1,000 characters
  with an "[… N characters omitted …]" marker, and an output the client split into 12k rows counts as one
  event. A 7 MB log now costs one small call instead of ~150, so the summary backlog drains [F-341]. The
  stored journal keeps every character.
- Agents: names may be Cyrillic (Russian, Kazakh) as well as Latin, one alphabet per name, so a Cyrillic
  «а» cannot hide inside «aaron». Names are NFC-normalized; a new name is refused when it matches an
  existing one ignoring case or reads the same across alphabets («ТОМ» against «TOM»). AgentComm,
  agent status, memory policy and connection lookups now match Cyrillic names in any case.
- Memory: automatically captured turns and session summaries keep the file paths they mention (they
  were stored as `[LOCAL_PATH]`, so a summary could not say which file changed). Secrets, tokens and
  credential URLs are still removed, and paths of credential files (`.ssh`, `.aws`, `.env`, `*.pem`,
  `*.key`, keychains, `credentials`/`secrets` folders) read `[REDACTED:credential-path]`. Logs, error
  messages and support output keep hiding all local paths.
- Search: without embeddings, a Russian word also finds its other case and number forms («миграция»
  finds «миграцию», «базы» finds «база»): recall, session search, entity and dashboard search add a
  query-side stem as a prefix term next to the exact word, which still ranks first. No reindex or
  migration; English, Kazakh and short words are searched as before.

## 5.0.16 — 2026-10-03

- Sign-in: Google sign-in lands in Qoopia at once, with no confirmation email and no code. A sign-in
  request is bound to the network it started from instead of a six-digit code: the Google return or the
  email link completes it only from that network, so a link started by someone else still signs nobody in.
  The email link page confirms by itself on the starting network; a new account gets one welcome email
  without links. Website and iPhone profile sessions last a year and renew on every visit (they ended after
  7 days). Deploy the account service before the servers; clients up to 5.0.15 keep their code.
- Dashboard: the owner is the first agent row (whole workspace, no switches), the steward second, then agents
  by runtime (Claude, Claude Code, ChatGPT, Codex, Grok, Muse, Hermes). Rows are compact with inline
  autosave and shared-context switches; the agent page opens on sessions, notes and search. Overview shows
  tiles for active agents, connections, bridges and files with a live activity feed, newest first, where a
  repeated event is one line with a count. Connections is one list of connected apps with two plain states
  and Disconnect; abandoned drafts are hidden after 24 hours. AgentComm threads show the newest message
  first. Files has folders, a path bar, New folder and Upload.
- Files: new MCP tool `file_put` lets any agent create or append a text or base64 file in its workspace
  (by default in a folder named after the agent); an agent replaces only files it uploaded.
- Memory: the maintenance worker summarises only conversations active in the last two hours; a finished
  conversation stays stored and searchable and is no longer caught up. The continuity checkpoint has its own
  model budget and yields to interactive calls; a timeout on a one-message batch backs the session off
  (F-341). The note-write clock is per workspace, and "as of now" sees a burst of writes (F-339). Recall
  starts FTS joins from the index (F-340: Linux recall 79 → 0.2 ms at 5000 notes).
- `qoopia version` reports trust from the verified bundle manifest (F-338).
- Fixes: protected-resource metadata advertises the exact OAuth resource; identity and provider responses are
  read with a size bound; `setup` names the client config under `CODEX_HOME` / `CLAUDE_CONFIG_DIR`; profile
  and local sign-in refuse duplicate cookies; the connection verification challenge is compared in constant
  time.
- Internal: one MCP tool-call path, one OAuth grant pipeline and shared helpers (`src/` −283 lines). Database
  schema stays 48; agent kit revision stays 9.

## 5.0.15 — 2026-10-02

- Access (OWNER DECISION, ADR-020): every agent has one shared-context toggle. On (the default for every
  agent, including existing ones) it reads the notes, session transcripts and agent-to-agent threads of its
  workspace's sibling agents; off, only its own. The owner switches it on the agent page in the dashboard, the
  steward with `agent_set_shared_context`. No agent reads outside its workspace (`session_search` scope `all`
  and recall `cross_workspace` stay in the workspace). `claude-privileged` is no longer a category: existing
  rows act as ordinary agents, management rights (OAuth client registration and consent) belong to the
  steward and the human owner, and new agents cannot be created with that type.
- Security hardening from the 2026-10-02 audit: session ids held by another agent or workspace answer like
  missing ones; AgentComm resolves foreign agents only inside the owner boundary and requires thread
  participation; outbound webhooks, embedder, reranker and tailer refuse redirects and bound response bodies;
  dashboard cookie mutations require `X-Qoopia-CSRF`; duplicate session cookies are refused; forwarded host
  headers count only from a trusted proxy; HSTS on public HTTPS surfaces; authenticated JSON is `no-store`;
  file downloads are served as octet-stream with a CSP sandbox; a URL parameter can no longer widen an MCP
  connection's access profile; uploads from OAuth connections are refused.
- HTTP: request bodies get a delivered 413/408 and idle keep-alive sockets close after 30 s; client-input
  errors keep their 4xx; wrong methods get 405 with `Allow`; HEAD answers like GET without a body; a
  read-only database is refused before the port is bound; a newer schema than the build is refused at start,
  migrate and `/ready`; `/ready` reports write capability and free space (`QOOPIA_MIN_FREE_BYTES`, default
  64 MiB).
- Sign-in: hosted e-mail owner sign-in is bound to the browser that started it with a six-digit code (deploy
  the account service before the servers); owner sign-in start is rate limited per client so it cannot be
  locked out.
- Memory and recall: recall shares its 4 KB budget across rows, drops stop words, keeps one-character CJK
  terms and control-free FTS queries; `session_save` accepts an optional `message_id` for retries; note
  writes take the write lock up front; maintenance survives referenced task-bound rows; built-in embeddings
  run in a worker (no first-recall stall) and load in the standalone build.
- Dashboard: one server-side search request per query with paging, notes paging, polling keeps focus,
  localized error states with Retry, design tokens from DESIGN.md, accessibility fixes (axe: 0 violations).
- Install and delivery: `qoopia open` keeps serving without a browser and prints an SSH tunnel hint; clear
  messages for not installed, already running and port in use; interrupted installs and uninstall leave a
  root that installs again; updates refuse downgrades, show versions in the plan and prune old bundles; a
  rolled-back desktop update stays rolled back; the agent kit ships in English beside Russian (kit revision
  9); new `memory-unlink` and `instructions remove` commands.
- Release and operations: both images run a verify stage and carry Qoopia OCI labels; the sign-in image is
  stamped and reports `release_sha`; `release-health` sends OK/ALERT transitions to the owner's alert
  channels (`QOOPIA_OPS_CHANNELS_FILE`); CI runs once per commit, advisories run as a separate daily job;
  lint denies warnings and typecheck covers tests, benchmarks and the SDK.
- Database schema 48: migration 048 adds read-path indexes (agent list, AgentComm inbox, files, note deletes) and
  corrects legacy `updated_at_ms` values left 1 ms early. Startup stays schema-read-only: take a backup and run
  `bun run migrate` before starting the new release.
- Website: download button clicks are counted anonymously for everyone (as before); docs#privacy now says so.
  Page views and other site statistics stay opt-in.
- Data, log, backup and export directories, and exported files, are refused when they stay group/other
  accessible after Qoopia tightens them to 0700/0600. This used to be a warning; now startup, install,
  scheduled backups and exports stop. Before upgrading, check that `data`, `logs` and `backups` under
  `QOOPIA_ROOT` are owned by the server user or already 0700.
- Without `QOOPIA_INSTANCE_ID`, the instance identity in `/health` and `/ready` is `<role>:<port>` and no
  longer contains the machine hostname. A legacy `export_bundle` replay that spans this upgrade on such an
  instance is refused as a conflict; set `QOOPIA_INSTANCE_ID` to the previous value to keep it stable.

## 5.0.14 — 2026-09-30

- Agent onboarding confirms the first successful qoopia_protocol call on the exact OAuth connection. No temporary verification prompt is needed in the dashboard; older clients retain compatibility.
- Owner consent reuses the signed-in browser session, including cross-site entry with SameSite cookies. Client permissions remain explicit; agent tokens cannot stand in for the human owner.
- Pending applications stay visible; one setup request, clipboard recovery, and automatic status refresh replace the previous verification steps.
- Instruction refresh preserves agent identity and container-local reader paths. Protocol kit revision 7; database schema remains 47.
- Updated browser acceptance covers the new onboarding path. Existing verified connections, agents and memory policies are retained.

## 5.0.13 — 2026-09-30

- Update MCP transitive dependencies fast-uri and ip-address to patched versions; dependency audit reports no vulnerabilities.

- Distinguish Muse.app from Muse Code CLI; retain existing verified connections and accept meaningful agent names.
- Let the steward prepare a scoped owner review link without creating duplicate agents or granting access.
- Copy setup and verification together for cloud Muse and Grok Bot; display native connections and unfinished drafts accurately.
- Recover timed-out memory checkpoints using smaller source batches. Publish instruction kit revision 6; schema remains 47.

## 5.0.12 — 2026-09-24

- Add guided remote MCP setup for Muse Code and Grok Bot while preserving existing client connections and OAuth records (schema 47).
- Make the built-in ChatGPT/Claude agent more responsive in the dashboard and Telegram: lighter status reads, batched native output persistence, visible tool progress, lazy folder listing, and a bounded inactivity recovery path.
- Keep Profile and the owner-only panel inside the signed-in dashboard. The owner panel remains restricted to the configured human owner account.
- Publish protocol kit revision 5 with setup guidance for the added clients. Native iOS remains a separate TestFlight version/build.

## 5.0.11 — 2026-09-23

- Open Profile inside the signed-in dashboard on Mac, web and mobile without asking for another email sign-in. Keep workspace details and logout in the same session.
- Keep the separate owner panel behind its own account-service authorization; no permissions or stored data change.

## 5.0.10 — 2026-09-21

- Linked native agents refresh managed instructions at session start, preserving role and user edits. Stale kits are visible in protocol and health responses.
- Explicit instruction refresh reports failed profiles and refuses downgrades.
- Release schema is derived from verified signed package inventories and must agree across platforms.

## 5.0.9 — 2026-09-21

- Theme-aware favicon: black in light browser chrome, white in dark chrome.
- Approved Graphite logo, typography and palette in sign-in and update emails, connection guides and compatibility asset URLs.
- Remove obsolete font payloads; retain readable email font fallbacks.
- iPhone installation page explains native TestFlight access and shows its actual availability.
- Includes the 5.0.8 email-to-dashboard handoff fixes for connected iPhone workspaces. Schema remains 46; existing data and connections are preserved.

## 5.0.8 — 2026-09-21

- Ship the approved Graphite dashboard: Overview on entry, compact single-column navigation and a persistent chat available across pages.
- Keep agent setup, subscription sign-in, real provider/model selection, approvals, Stop and Telegram inside the chat panel; retain drafts and conversations when navigating.
- Apply the exact approved Q mark, wordmark and Manrope to dashboard/account surfaces and the Mac app/tray. Responsive layouts retain mobile touch targets and English/Russian copy.
- Preserve the signed legacy-installation upgrade compatibility fix from 5.0.7. Schema remains 46.
- Native iPhone project is included in source; TestFlight distribution remains pending Apple signing and upload and is not part of this desktop release.

## 5.0.7

- Fix local desktop upgrades from 5.0.4 and earlier inline-dashboard packages.
  The new bundle verifier incorrectly required an extracted dashboard script in
  the old signed installation, stopping launch with “could not prepare this update”.
  Existing data, connections and the normal signature/inventory checks are preserved.
  No database schema change.

## 5.0.6

- Returning from «only on request» to automatic no longer costs a batch of messages. A client
  replays from its own cursor, so the batch that resumes a session carries turns from the manual
  period and turns from after it; the whole batch used to be dropped to be sure of excluding the
  first kind. Each message is now judged on its own: while an agent is manual the server records
  the ids it refuses — identifiers only, never text, role or any digest — and drops exactly those
  on replay. The message timestamp remains the second filter, for a client that was away for the
  whole period. Schema 46.

## 5.0.5

- The owner can confirm or decline a manual agent's prepared save straight from Telegram. The
  question is asked once, only the bound owner can answer it, and a decided or expired request
  never reaches the chat.
- Codex accepted for the first time against the real client, alongside Claude Code. Codex needs its
  project trusted and its hooks trusted once in `/hooks`; `scripts/memory-policy-canary.ts
  --hook-trust bypass` exercises the adapter without that trust and reports which was used.
- Corrected what the manual guarantee covers. A client keeps its own delivery cursor, so a turn
  held during manual can still leave an empty session row once auto returns — an id and a timestamp,
  no messages, no summary, no note. Its content is what never exists. Refusing the row was tried and
  reverted: it dropped the first batch after the switch, losing a real auto turn instead.

## Unreleased

- Deployed to the hosted server on 2026-09-20: schema 45, release `936ab4d`. Existing agents keep
  automatic saving; nothing was switched to «only on request».
- A prepared save in «only on request» no longer touches the database at all — it waits in the
  server's memory and only the owner's decision writes the note.
- Closed the remaining ways into memory while an agent saves only on request: agent tasks,
  `skill_upsert`, `extraction_preview`.
- A manual period can no longer be backfilled, and the guard no longer depends on the client clock.
- Eight existing agents connected to automatic capture in their own runtimes.

- Dashboard and OAuth consent pages no longer allow inline scripts (`script-src 'self'`); the bridge invite
  page allows its one script by hash. Inline styles remain allowed and are named as the residual exception.
- One agent contract: `qoopia_capabilities` reports every mechanism as available, forbidden,
  client_unsupported, needs_setup or faulty, with the reason and the action; the agent card shows the same.
- «Только по команде»: a note from a manual agent waits for the owner's confirmation (24 h, one use);
  `note_update`, `session_summarize` and `entity_upsert` follow the same policy.
- A manual agent's dashboard/Telegram chat keeps no conversation text in the database.
- A manual period can no longer be backfilled by a client that kept its transcript cursor (found by the
  real-client canary, `scripts/memory-policy-canary.ts`).
- Per-agent memory policy: automatic capture stays on by default; the workspace owner switches one agent to manual and back with a single command. Manual records nothing new while reading, restoring and the conversation keep working. Schema 45.
- The release monitor requires an explicit expected schema instead of a built-in number.
- The profile news form shows localized messages instead of raw network errors.
- New migrations state reader/writer compatibility, the chosen recovery and the fate of later data.

## 5.0.4 - 2026-09-17

- Telegram pairing, pending messages and delivery receipts persist across a restart; subscription sign-in resumes waiting work automatically.
- Stop cancels the active task and the queue.
- Permission requests and subscription recovery are available directly in the dashboard.
- Claude finishes writing its native transcript before completing a turn, so assistant replies survive when a conversation continues.
- Schema 44. Details: docs/operations/unified-release-504-20260917.md.

## 5.0.3

- Consolidate authorization checks and preserve administrative write access consistently.
- Split dashboard sessions and recall configuration; remove unused code and reduce runtime dependency cycles.
- Parse runtime dependencies with TypeScript and reject new cycles.
- Authenticate packaged inventories and require matching source commits before generating release metadata.

## V4 Closeout - 2026-07-17

- finalized Qoopia V4 release closeout from accepted runtime SHA `9249309c69572f42a4cc8fa838f85089c93f39eb`
- live production runtime version at closeout remained `4.0.0-rc.1`; the `v4.0.0` release tag is created only after final independent PASS
- closed controlled rollout through production Rings 2-6 with schema 32, green `health`/`ready`, and global V4 behavior flags enabled
- kept `QOOPIA_V4_EVENT_OUTBOX=false` during closeout; external event egress remains separately authorized
- recorded fresh verified production backup `pre-v4-final-20260717T224608Z`
- published final release manifest, closeout draft, and P10/P11 checkpoints
