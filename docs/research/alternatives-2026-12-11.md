# Ripple: competitive landscape for agent-to-agent messaging between coding-agent sessions

All sources were read on **2026-12-11**. Commits, versions and GitHub stats (stars, last push) are snapshots taken on that date through the GitHub API (`gh api repos/<owner>/<repo>`). Reference-style links (for example `[amr]`) resolve to the source list at the end of the file. Ripple's own facts come from the brief and are taken as given, except where a Ripple source file is cited.

---

## 1. Per-project findings

### 1.0 Ripple (baseline, from the brief)

- One self-contained binary (TypeScript compiled with Bun, embedded SQLite). The `ripple serve` daemon listens on loopback only and serves MCP over Streamable HTTP (2026-07-28 and 2025-06-18).
- Each agent has a name, a bearer token, and a persistent inbox bound to the agent, not the session. Messages survive daemon restarts.
- Message kinds are note, question, answer and result. A question is settled by exactly one answer; it can be withdrawn, and it is abandoned when its agent is removed. Replies form conversations, and sends are idempotent through an idempotency key.
- Ten MCP tools. `wait` is a blocking long poll that an in-process event releases (default 50 s).
- An agent skill is installed with `ripple skill install`.
- Not yet built: waking idle sessions, multi-machine messaging, encryption at rest.
- Extra facts from the Ripple repo at commit `4f54006`:
  - The license is MIT ([ripple-lic]).
  - `send` takes one recipient agent name, `to` ([ripple-send]).
  - Token rotation exists as a use case ([ripple-rotate]).

### 1.1 MCP Agent Mail: the closest competitor

**What it is.** The Python original, `Dicklesworthstone/mcp_agent_mail`, is now described as "Deprecated: superseded by mcp_agent_mail_rust, the maintained Rust rewrite" ([amp-repo]). Its README says it is "no longer maintained; use the Rust version for new installs" ([amp]). Everything below is about the maintained Rust project unless marked "Python".

- It is "A mail-like coordination layer for AI coding agents, exposed as an MCP server with 47 tools and 25 resources, Git-backed archive, SQLite indexing, an interactive 16-screen TUI, a server-rendered web UI, and an agent-first robot CLI" ([amr]).
- **License.** "MIT License (with OpenAI/Anthropic Rider)". The rider says "no rights are granted to any Restricted Party" (OpenAI, Anthropic, their affiliates, and anyone acting on their behalf). For those parties, "use" explicitly includes "executing, benchmarking, testing" and incorporating the software into "any dataset, training corpus, evaluation harness" ([amr-lic]). The Python repo carries the same rider ([amp]). GitHub reports the license as `NOASSERTION` ([amr-repo]). This is not an OSI-approved open-source license.
- **Language and install footprint:**
  - It is written in Rust ([amr-repo]).
  - The one-liner installer "downloads the right binary", and it "verifies the release with `minisign` and refuses to install without it" ([amr]).
  - Prebuilt binaries cover Linux, macOS and Windows ([amr]).
  - The CLI is `am` and the server binary is `mcp-agent-mail` ([amr]).
  - Source builds need nightly Rust ([amr]).
- **Activity.** The Rust repo has 315 stars, its last push was 2026-12-09 (commit `5ba7865`), and its latest release is v0.3.41 (2026-11-21) ([amr-repo]). The Python repo has 2,251 stars and was last pushed on 2026-12-03 ([amp-repo]).

**Harness reach.**
- Supported agents are "Claude Code, Codex CLI, Gemini CLI, Oh My Pi (OMP), GitHub Copilot CLI, and any MCP-compatible client" ([amr]).
- Transports are stdio and HTTP (`http://127.0.0.1:8765/mcp/`). The installer configures detected clients for HTTP ([amr]).
- Python integration scripts install `PostToolUse` hooks for Claude Code, Codex, Gemini and Factory Droid. Those hooks remind an agent about unread mail, "Rate limited to at most once per 2 minutes" ([amp]).
- In Rust, `am check-inbox --agent "$AGENT_NAME" --rate-limit 120` is the "native authoritative path" that replaces the legacy hook script ([amr-migr]).

**Persistence.**
- "Git stores the durable human-auditable artifacts, while SQLite stores the queryable operational state" ([amr]).
- If SQLite is lost, `am doctor reconstruct` rebuilds it from the Git archive ([amr]).
- In a 60-agent swarm test with a server kill midway, "no acknowledged message was lost across the kill" ([amr]).
- **Identity is bound to the agent, not the session.**
  - Names of "live, retired, or deregistered identities remain reserved". Their credentials and message history are preserved ([amr]).
  - Each agent has a registration token that can be rotated or revoked ([amr]).
  - An opt-in `MESSAGING_SESSION_IDENTITY=true` lets an MCP session act as identities it created without passing the token ([amr]).
  - A new session can therefore act as the same agent and read its inbox. This is the same model as Ripple.

**Message semantics.**
- Messages carry "subjects, CC/BCC, acknowledgments, and importance levels" and live in threads ([amr]).
- Calls include `send_message`, `reply_message` and `thread_id` ([amr]).
- There is `ack_required` plus `acknowledge_message`, and a resource view `resource://views/ack-overdue/{Agent}` ([amr]).
- A project-wide mailbox (`project:<slug>`) stores a message once for every agent in the project ([amr]).
- Cross-project messages require an approved contact link (`macro_contact_handshake`) ([amr]).
- There is no question or answer message kind, and nothing like "a question settled by exactly one answer" appears in the tool list ([amr]).
- **Idempotency.** `file_reservation_paths` accepts an `idempotency_key`, and the README says "this is not a blanket idempotency claim for every mutating tool" ([amr]). No idempotency key is documented for `send_message`.

**Waiting and waking.**
- None of the 47 tools is a blocking wait or long poll. The messaging tools are `send_message`, `reply_message`, `fetch_inbox`, `fetch_topic`, `fetch_inbox_events`, `get_message_delivery_receipt`, `acknowledge_message`, `mark_message_read` and `mark_all_read` ([amr]).
- `fetch_inbox_events` is "a durable, recipient-scoped delivery feed for monitors" with restart-safe cursors ([amr]).
- Optional "signal files" can be watched "via inotify/FSEvents/kqueue for zero-poll notification". They are off by default (`NOTIFICATIONS_ENABLED=false`) ([amr-struct]).
- Agent Mail does not wake an idle agent. Hooks only remind an agent that is already running tool calls ([amp]).

**Identity and security.**
- The server offers HTTP bearer or JWT auth and per-agent registration tokens ([amr]).
- `am serve-http --host 0.0.0.0` can bind beyond loopback, and `--no-auth` exists ([amr]).
- The container image refuses to start unauthenticated on non-loopback addresses ([amr]).
- Its documented limitation is "**Single-machine coordination.** ... Not a distributed system" ([amr]).

**Scope beyond messaging.** It also does much more than messaging:
- Advisory file reservations (leases) with a pre-commit and pre-push guard ([amr]).
- Build slots ([amr]).
- Hybrid search ([amr]).
- A cross-project "product bus" ([amr]).
- A 16-screen TUI and a web UI with a "Human Overseer" compose form ([amr]).
- Static mailbox export ([amr]).
- Beads task-tracker integration ([amr]).

**Strengths Ripple lacks.**
- Full-text and semantic search (`search_messages`, `summarize_thread`).
- File reservations with a Git guard.
- CC/BCC and project-wide fan-out.
- A human TUI and web UI.
- Ack-overdue views.
- Durable event cursors for monitors.
- A Git-backed audit archive with rebuild.
- Contact policies across projects.
- Attachments.
- Inbox reminder hooks for several harnesses.

### 1.2 Herdr

**What it is.**
- Herdr calls itself "the runtime your coding agents live on". It is "one rust binary, no electron" ([herdr-readme]).
- `ogulcancelik/herdr` resolves to the canonical `herdrdev/herdr` ([herdr-repo]).
- It is Apache-2.0, written in Rust, has 55,185 stars, and was last pushed on 2026-12-05 (commit `fc0f99a`). The latest stable release is v0.9.5 (2026-10-14), and preview builds are newer ([herdr-repo]).
- It installs with `curl … | sh`, brew or mise ([herdr-readme]).
- It is a terminal multiplexer: agents run inside its panes, and "herdr doesn't wrap or replace them; it owns their terminals" ([herdr-readme]).

**How agent-to-agent "messaging" works.** There is no message store. One agent drives another agent's terminal:
- `agent prompt` "submits text plus encoded Enter and honors the terminal's live bracketed-paste mode". It can prompt an agent that is already working ([herdr-auto]).
- The reply is whatever the other agent prints. The caller reads it with `agent read … --source recent-unwrapped --lines 120` ([herdr-auto]).
- The docs suggest that when "a full response is still unavailable, ask the agent to write it as Markdown in a temporary directory and reply only with the file path" ([herdr-auto]).
- Transport is "newline-delimited JSON over a local socket", meaning a Unix domain socket, or a named pipe on Windows ([herdr-sock-live]).

**Harness reach.**
- Any terminal agent works. Recognized `--kind`s include `pi`, `claude`, `codex`, `gemini`, `cursor`, `omp`, `opencode`, `copilot`, `amp`, `grok`, `letta` and others ([herdr-auto], docs/next).
- An agent skill teaches agents the `herdr` CLI, and it applies only when `HERDR_ENV=1` is set ([herdr-skill]).

**Persistence.**
- Messages are not stored, and "Event history is not durable" ([herdr-sock-live]).
- An agent name is "a convenient alias for the current agent in that pane… cleared when that agent exits" ([herdr-auto]). Identity is therefore bound to the pane and the live process.
- After a server restart, processes do not survive. The layout is restored, and supported agents can resume their native sessions ([herdr-state]).

**Message semantics.**
- There are no threads, acknowledgements, idempotency or request/response pairing.
- `agent wait` "does not track individual turns" ([herdr-auto]).
- The docs say: "A timeout or `agent_prompt_stalled` does not prove that no input was sent. Read the agent before retrying to avoid submitting the same prompt twice" ([herdr-auto]).

**Waiting and waking.**
- `agent.wait` "is server-owned and event-driven" ([herdr-sock-live]). It waits on lifecycle states (`working`, `blocked`, `done`, `idle`, `unknown`), not on messages ([herdr-auto]).
- Typing a prompt into an idle agent's pane does wake it. This is the mechanism Ripple's ADR 0022 plans to use.

**Identity and security.**
- The pages read describe no authentication step for the socket (see Unverified).
- Multiple machines appear in one TUI over SSH ([herdr-machines]). However, "IDs and agent names are scoped to one server; selecting another machine in the TUI does not retarget CLI commands running in an existing pane" ([herdr-auto]).

**Scope.** Herdr is a terminal and session runtime: layouts, panes, plugins, worktrees, remote machines and session restore ([herdr-readme], [herdr-sock-live]).

**Strengths Ripple lacks.**
- It wakes and drives idle agents of any harness.
- It knows each agent's lifecycle state (blocked, idle, done) and can wait on it, event-driven.
- It can start helper agents in new panes.
- It shows remote machines in one view.

### 1.3 Claude Code native messaging (agent teams, subagents, cross-session messaging)

Claude Code has **two** native mechanisms. The brief mentioned only agent teams.

**(a) Agent teams** ([cc-teams])
- They are "experimental and disabled by default". They are enabled with `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`.
- A team lead session spawns teammates, which are "separate Claude Code instances".
- The parts are a shared task list and a "Mailbox". "Each agent's mailbox is a JSON file at `~/.claude/teams/{team-name}/inboxes/{agent-name}.json`."
- Delivery: "when teammates send messages, they're delivered automatically to recipients". "Idle notifications" tell the lead when a teammate stops. Broadcast does not exist: "To reach everyone, send one message per recipient".
- "Task claiming uses file locking to prevent race conditions".
- Persistence and limits:
  - "Claude Code removes the team config directory when the lead's session exits normally". The task list stays on disk.
  - "`/resume` and `/rewind` do not restore in-process teammates".
  - "One team per session… You can't… share a team across sessions."
  - "No nested teams."
  - Spawning teammates "requires an interactive session". With `-p`, which includes the Agent SDK, Claude "doesn't spawn teammates".

**(b) Cross-session messaging** ([cc-xs])
- It requires Claude Code v2.1.224 or later on macOS and Linux. It is "on with nothing to enable".
- Claude uses `ListAgents` and `SendMessage` to reach the following:
  - subagents;
  - teammates;
  - other local sessions ("A session appears only when it binds an inbox socket");
  - cloud sessions;
  - Remote Control sessions on other machines.
- **Transport.** On the same machine, messages travel "over a per-session socket… never through Anthropic servers". To another machine or the cloud, they go "through Anthropic servers" over Remote Control, which needs a claude.ai sign-in.
- **Waking.** "When the receiving session is idle, Claude Code starts a new turn with the message." `SendMessage`'s `notify_when_idle` subscribes to one notice "when that session next goes idle or exits". It works only with local sessions and expires after 12 hours.
- **Persistence and identity.**
  - Messages go to live sessions. Claude Code "holds at most 100 messages" and "queues at most 50 accepted messages for Claude to read". `dialogExpiry: "never"` keeps held messages "until the session ends".
  - A message to an `offline` Remote Control session "arrives only after that session's machine reconnects".
  - A session is addressed by its name (`/rename` or `--name`) or by a short identifier.
  - The pages describe no store that outlives a session. Identity is bound to the session.
- **Semantics.**
  - Messages are "Plain text only".
  - The receiver "can reply to the sender with `SendMessage`".
  - There is no question kind, threading or acknowledgement.
  - Loops are throttled. A same-machine message larger than "about a million characters" is refused.
- **Trust and security.**
  - An incoming message "can't approve anything". Commands in it don't run.
  - Delivery is governed by `crossSessionInbound` (`accept`, `hold` or `refuse`). There is also `isolatePeerMachines`.
  - The socket is restricted to the OS user. On Windows it needs a key.
  - A per-session `CLAUDE_CODE_MESSAGING_TOKEN` is exported so that "a script or hook" can post into the session.
- **Channels** are a related feature ([cc-channels]). "A channel is an MCP server that pushes events into your running Claude Code session". Channels are in research preview and allowlisted. Notably, Claude Code "doesn't register a channel server that negotiates protocol revision 2026-07-28".

**What it connects, and what it does not.**
- It connects Claude Code sessions only. That covers subagents, teammates, local, cloud and Remote Control sessions ([cc-xs]).
- No other harness is a documented peer. Codex, OpenCode and OMP are not on the list.
- The inbox socket does accept posts from scripts and hooks ([cc-xs]). Agent Relay states that Claude Code's `crossSessionInbound` setting governs Relay's delivery into Claude Code ([relay-agents]).

**Strengths Ripple lacks.**
- It wakes idle sessions natively.
- It crosses machines through Remote Control.
- Idle and exit notifications.
- Inbound trust controls: hold, approve and refuse, plus a classifier review in auto mode.
- Loop and burst throttling.
- Zero setup.

### 1.4 Google A2A (Agent2Agent) protocol

**What it is.**
- It is "An open protocol enabling communication and interoperability between opaque agentic applications", under the Linux Foundation and contributed by Google ([a2a-readme]).
- It is Apache-2.0 and has 26,924 stars. The latest release is v1.0.1 (2026-05-28). The spec page lists 1.0.0 as the "Latest Released Version" ([a2a-repo], [a2a-spec]).
- SDKs exist for Python, Go, JS, Java, .NET and Rust ([a2a-readme]).
- It is a protocol, not a product. There is nothing to install beyond the SDKs.

**Harness reach.**
- It has bindings for JSON-RPC, gRPC and HTTP+JSON/REST. Discovery uses "Agent Cards" ([a2a-spec]).
- Among coding-agent harnesses, Gemini CLI ships an A2A server package marked "experimental and under active development". It requires a bearer token and checks that the request `Host` is loopback ([gem-a2a]).
- No A2A support was found in Claude Code, Codex or OpenCode in the sources read.
- A2A's own framing is that MCP "deepens a single agent" while A2A "connects agents across that boundary", for example to "another team, another department, or a partner organization" ([a2a-mcp]).

**Persistence.** Tasks are "stateful and progress through a defined lifecycle". Storage and retention are left to the implementation: agents "MAY implement context expiration or cleanup policies" ([a2a-spec]).

**Message semantics.**
- Exchanges follow a request/response model around Tasks. Task states include `SUBMITTED`, `WORKING`, `INPUT_REQUIRED`, `AUTH_REQUIRED`, `COMPLETED`, `FAILED`, `CANCELED` and `REJECTED`.
- `contextId` groups multi-turn exchanges.
- "Send Message operations MAY be idempotent. Agents may utilize the messageId to detect duplicate messages" ([a2a-spec]).
- Communication is client to server: the remote agent is "opaque". There is no peer inbox and no question kind with exactly-one-answer semantics. The closest analogue is the `INPUT_REQUIRED` state ([a2a-spec]).

**Waiting and waking.**
- Send is "blocking by default" until the task reaches a terminal or interrupted state ([a2a-spec]).
- Streaming uses SSE, and "Push Notifications (WebHooks)" POST to a client URL ([a2a-spec]).
- The server agent must be a running HTTP endpoint. Waking an idle CLI session is out of scope.

**Identity and security.** Security schemes include API key, HTTP auth, OAuth2, OpenID Connect and mutual TLS, declared in the Agent Card ([a2a-spec]). The protocol is designed for multi-machine and cross-organization use ([a2a-readme]).

**Fit for local coding-agent sessions.**
- Interactive coding sessions are not HTTP servers. A2A's model is a client calling a remote opaque agent, not peer sessions sharing a mailbox.
- It fits Ripple better as a possible **gateway or interop surface** than as a competitor.
- Relaycast, the engine behind Agent Relay, already serves an "A2A gateway (`/.well-known/agent-card.json`, `/a2a/*`)" ([relay-api]).

### 1.5 Orca (stablyai/orca): public, and close on question semantics

**What it is.**
- The repo describes Orca with "Orca lets you run a fleet of bots with your own subscription (e.g. Claude Code, Grok, Agy, Codex)" ([orca-repo]).
- It is MIT-licensed, written in TypeScript, has 174,633 stars, and was pushed on 2026-12-11. Its latest release is v1.4.305 (2026-12-11) ([orca-repo]).
- It is an Electron desktop app (`"electron": "45.6.1"`) with a mobile companion and remote servers ([orca-pkg], [orca-readme]).
- Orchestration is **experimental**: "Enable orchestration under Settings → Experimental… The CLI talks to the running Orca runtime" ([orca-orch]).
- Orca's primary docs are public. The brief allowed that they might not be.

**Harness reach.** `worker-start --agent` takes "any Orca agent ID", for example `claude`, `codex`, `copilot`, `cursor`, `antigravity`, `muse`, `opencode` ([orca-orch]). The interface is a CLI (`orca orchestration …`) driven by the agent's shell, not MCP ([orca-orch]).

**Persistence.**
- A Run is a "durable namespace and home inbox" ([orca-orch]).
- Orchestration state lives in a SQLite database (`new Database(dbPath)` in `orchestration-db.ts`) ([orca-db]).
- Identity is bound to the Run and the Dispatch ("one attempt of a task on a terminal"), or to a terminal handle or `orca_session_id`, rather than to a named agent ([orca-orch]).
- "Records persist." `send --to dispatch:<id>` can "reopen a resumable session, or start a follow-up Task" ([orca-orch]).

**Message semantics.**
- Message types are `status`, `dispatch`, `worker_done`, `escalation`, `question` and `heartbeat` ([orca-orch]).
- Group addresses are `@all`, `@idle`, `@claude`, `@codex` and `@worktree:<id>` ([orca-orch]).
- **Questions.** `orca orchestration ask --question … --options …` records a question. The answer comes from `orchestration reply --id <message_id>` ([orca-orch], [orca-guide]).
  - In code, an answered question receiving a *different* answer throws `answer_conflict` ("already has a different answer"). The *same* answer returns `duplicate: true` ([orca-q]).
  - Pending questions are `closed` when their Dispatch becomes inactive ([orca-q]).
  - This is the same "settled by exactly one answer" rule Ripple has.
- **Decision gates** follow the same rule: "The first resolution is kept. Repeating it succeeds; a different resolution fails with `answer_conflict`" ([orca-orch]).
- No asker-side withdraw command was found in the docs (see Unverified).

**Waiting and waking.**
- `ask` "returns at once with `pending: true`. Add `--wait`… to block until the answer". `check --wait` waits for the next delivery ([orca-orch]).
- "Orca wakes the coordinator when a worker reports, asks, or stops." Also, "`send` wakes its recipient" ([orca-orch]).
- `--interrupt` stops a busy worker's turn so that the message becomes its next input ([orca-guide]).
- Orca "never types your words into a terminal agent's input (it reads mail through `check`)" ([orca-orch]).

**Identity, security and multi-machine.** "Federated workers" can run on paired servers (`--on <server>`), on SSH hosts or on cloud VMs ([orca-orch], [orca-readme]).

**Scope.** Orca is a full orchestrator:
- Runs, Tasks with DAG dependencies, Dispatches and supervised workers ([orca-orch]).
- Permission approve and deny relays ([orca-orch]).
- Worktree creation ([orca-orch]).
- Bots in Slack, Linear and GitHub ([orca-readme]).
- A mobile app and diff review ([orca-readme]).

**Strengths Ripple lacks.**
- It wakes and interrupts recipients.
- It reaches across machines through paired servers.
- Group addressing.
- Task DAGs and decision gates.
- Permission relay.
- A desktop and mobile human UI.

**Where it differs from Ripple.**
- It needs the Orca desktop runtime and an experimental flag.
- Its questions are worker-to-coordinator only, scoped to a Run or Dispatch.
- Its interface is a CLI, not MCP.

### 1.6 Agent Relay (AgentWorkforce/relay): the closest on cross-harness waking and multi-machine

**What it is.**
- It is "Infrastructure for coding agents", Apache-2.0, 1,185 stars. Its latest release is v18.22.0 (2026-12-10) ([relay-repo], [relay-readme]).
- The free open-source CLI needs "Node.js 22+": `npx -y agent-relay init`. A paid desktop app adds shared sessions ([relay-gs]).
- The messaging engine, Relaycast, is a "messaging store and router". It can be self-hosted as "a Node + SQLite server on port 8787" ([relay-api]).

**Harness reach.** Supported "local coding surfaces" are "Claude Code, Codex, Pi, Grok, Conductor, and ChatGPT (Codex sessions)". OpenCode "joins when `init` has set it up". Delivery is by "message injection" per tool, with a fallback to an MCP server ([relay-intro]). For Claude Code, delivery is controlled by Claude Code's `crossSessionInbound` setting ([relay-agents]).

**Persistence.**
- "Deliveries are the durable per-recipient queue behind delivery". The API has ack, fail and defer endpoints, and "Reconnecting nodes replay unacked work" ([relay-api]).
- Addresses look like `name@machine`, and "Each chat has its own" ([relay-intro], [relay-agents]). Identity is bound to the session.

**Message semantics.**
- Channels, DMs, group DMs, threads, reactions, search, read receipts and files are exposed as MCP tools: `send_dm`, `reply_to_thread`, `search_messages`, `check_inbox`, `get_message_readers` and others ([relay-mcp]).
- "Message-creating endpoints accept an `Idempotency-Key` header" ([relay-api]).
- No question kind or single-answer rule appears in the docs read. The docs tell agents: "End your turn after you send, then read the reply… The other agent's reply is the acknowledgement" ([relay-agents]).

**Waiting and waking.**
- "Messages arrive inside running sessions as new turns, and replies come back the same way" ([relay-gs]). Idle running sessions are woken.
- Over MCP, the server "can push `message.created`… notifications" when the host supports streaming. Otherwise "inbox polling is a fallback" ([relay-mcp]).

**Identity and security.**
- Solo mode runs "a private local server", with "No account is required". Team mode uses a hosted workspace key (`init --hosted`, `init --key`) or self-hosting ([relay-gs], [relay-intro]).
- Tokens are scoped: `rk_live_*` for workspaces and `at_live_*` per agent ([relay-mcp]).
- It works across machines ([relay-readme]).

**Scope.** Beyond messaging it offers integrations exposed as a virtual filesystem, shared session transcripts, and TypeScript "Flows" with human gates ([relay-readme]).

**Strengths Ripple lacks.**
- Waking by injection into running sessions of several harnesses.
- Teams across machines through hosted or self-hosted servers.
- Channels, group DMs and search.
- Durable delivery acks.
- Session transcript sharing.

### 1.7 Gas Town (gastownhall/gastown)

**What it is.**
- "Multi-agent orchestration system for Claude Code, GitHub Copilot, and other AI agents with persistent work tracking" ([gt-readme]).
- It is MIT-licensed and written in Go. It has 19,066 stars, was last pushed on 2026-11-14, and its latest release is v1.2.1 ([gt-repo]).
- Native installs need tmux 3.0+, Beads (`bd`) and Dolt ([gt-readme]).

**Harness reach.**
- Built-in presets are `claude`, `gemini`, `codex`, `kiro`, `cursor`, `auggie`, `amp`, `opencode`, `copilot`, `pi` and `omp` ([gt-readme]).
- "Claude uses hooks… for mail injection and startup". "For runtimes without hooks (e.g., Codex), Gas Town sends a startup fallback… `gt mail check --inject`" ([gt-readme]).

**Persistence.**
- `gt mail send` "Creates a bead (wisp) in the Dolt database… Persists across session restarts — survives agent death" ([gt-mail]).
- Workers have "persistent identity but ephemeral sessions" ([gt-readme]). Identity is bound to the agent.

**Message semantics.**
- Messages are typed protocol mail for its fixed roles: `POLECAT_DONE`, `MERGE_READY`, `MERGED`, `REWORK_REQUEST`, `HELP`, `HANDOFF` and others ([gt-mail]).
- `gt mail ack`, groups, queues and channels are available ([gt-mail]).

**Waiting and waking.** `gt nudge` "Sends a message directly to an agent's tmux session… 'wake up' signals", and "if the target session is dead, the nudge is lost" ([gt-mail]).

**Scope.** It is a full workspace manager with a Mayor coordinator, a merge queue (Refinery), escalation and convoys ([gt-readme]).

**Strengths Ripple lacks.** Waking through tmux nudges, injection hooks for several harnesses, and a durable work ledger.

**Where it differs from Ripple.** It is opinionated about roles and needs tmux, Dolt and Beads.

### 1.8 Ruflo (formerly claude-flow): brief

- `ruvnet/claude-flow` resolves to `ruvnet/ruflo`. It is MIT-licensed TypeScript with 84,082 stars, and its latest release is v3.85.6 ([ruflo-repo]).
- It describes itself as "the harness… around Claude Code and Codex that adds 100+ specialized agents, coordinated swarms, self-learning memory, federated comms across machines" ([ruflo-readme]).
- Its federation plugin claims "mTLS + ed25519" identity, a PII-stripping pipeline and "9 MCP tools + 10 CLI commands", including `federation_send` ([ruflo-readme]).
- It overlaps with Ripple only on cross-machine agent messaging. These claims come from the README and were not verified in code.

### 1.9 Agent-MCP (rinadelph/Agent-MCP): brief

- It is AGPL-3.0, uses Python 3.10+ and Node 18+, and has 1,317 stars ([amcp-readme], [amcp-repo]).
- The last commit on the default branch was 2025-10-09. A push happened on 2026-03-28 ([amcp-repo]). The project looks dormant.
- Its MCP tools include `send_agent_message`, `broadcast_message`, `request_assistance`, task tools and RAG over a "persistent knowledge graph" ([amcp-readme]).
- It offers "File-level locking" ([amcp-readme]).
- Its WebSocket transport takes `--auth-token` ([amcp-readme]).

### 1.10 Excluded after checking

- **AgentMail.** It is "the first email provider built for AI agents": real email inboxes behind an API, a hosted service ([agentmail]). It is not session-to-session messaging between coding agents.
- **Letta.** Letta's source now lives in `letta-ai/letta-code` ([letta]). The built-in multi-agent tools (`send_message_to_agent_async`, `send_message_to_agent_and_wait_for_reply`, tag-based fan-out) connect Letta agents only. I could not confirm them on a primary docs page (see Unverified).

---

## 2. Comparison tables

### 2.1 Product, reach and persistence

| | Footprint | License | Activity | Harness reach | Transport | Messages durable? | Identity bound to |
|---|---|---|---|---|---|---|---|
| **Ripple** | 1 binary, embedded SQLite, loopback daemon | MIT | — | Any MCP client (verified: Claude Code, OpenCode, OMP) | MCP Streamable HTTP | Yes (SQLite, survives restart) | **Agent** (name + token) |
| **MCP Agent Mail (Rust)** | 2 binaries (`am`, `mcp-agent-mail`); minisign for install | MIT + OpenAI/Anthropic rider (non-OSI) | 315★ (Python: 2,251★, deprecated); v0.3.41 | Any MCP client; hooks for Claude, Codex, Gemini, Droid | MCP stdio + HTTP | Yes (SQLite + Git archive) | **Agent** (name + registration token) |
| **Herdr** | 1 Rust binary + server | Apache-2.0 | 55,185★; v0.9.5 | Any terminal agent (24+ kinds) | Unix socket / named pipe, CLI | No (no store; events not durable) | Pane / live process |
| **Claude Code teams** | Built in (experimental flag) | Proprietary product | — | Claude Code only | JSON mailbox files | Until lead exits (team config removed) | Session / team |
| **Claude Code cross-session** | Built in (v2.1.224+) | Proprietary product | — | Claude Code only | Per-session socket; Anthropic servers for remote | No store beyond the live session (held ≤100) | Session |
| **A2A** | Protocol + SDKs | Apache-2.0 | 26,924★; v1.0.1 | HTTP agents; Gemini CLI experimental server | JSON-RPC / gRPC / REST over HTTP(S) | Implementation-defined | Agent Card / endpoint |
| **Orca** | Electron app + runtime + CLI | MIT | 174,633★; v1.4.305 | Claude, Codex, OpenCode, Copilot, Cursor… | CLI to the Orca runtime | Yes (SQLite) | Run / Dispatch / terminal |
| **Agent Relay** | Node 22 CLI (`npx`) + local or hosted server; paid desktop app | Apache-2.0 | 1,185★; v18.22.0 | Claude Code, Codex, Pi, Grok, OpenCode… | Injection + MCP + REST/WS | Yes (durable delivery queue; SQLite engine for self-hosting) | Session (`name@machine` per chat) |
| **Gas Town** | Go CLI + tmux + Dolt + Beads | MIT | 19,066★; v1.2.1 | 11 presets incl. Claude, Codex, OpenCode, OMP | CLI + hooks + tmux | Yes (`mail`, Dolt); `nudge` no | Agent (persistent identity) |
| **Ruflo** | Node/TS harness | MIT | 84,082★ | Claude Code, Codex (README) | MCP + federation (WSS) | Unverified | Unverified |
| **Agent-MCP** | Python + Node | AGPL-3.0 | 1,317★; dormant | MCP clients | MCP (HTTP/WS/Unix) | Unverified | Unverified |

### 2.2 Semantics, waiting and scope

| | Threads | Q/A with exactly one answer | Ack | Idempotent send | Blocking wait | Wakes idle agent | Multi-machine | Auth | Beyond messaging |
|---|---|---|---|---|---|---|---|---|---|
| **Ripple** | Conversations | **Yes** (+ withdraw, abandon on removal) | `acknowledge` | **Yes** (key) | **Yes** (`wait`, event-released, 50 s) | No (planned) | No (planned) | Bearer token per agent; loopback | — |
| **Agent Mail** | Yes (+ CC/BCC, subjects) | No | `ack_required` + overdue views | Not for sends (only reservations) | No (cursors, opt-in signal files, rate-limited hooks) | No (reminders only) | No ("single-machine") | Bearer/JWT, per-agent tokens | File leases, Git guard, search, TUI, web UI, build slots |
| **Herdr** | No | No | No | No (risk of double prompts) | `agent wait` on lifecycle state (event-driven) | **Yes** (types a prompt) | TUI over SSH; CLI per server | Not documented | Terminal runtime, layouts, plugins |
| **CC teams** | No | No | No | Not documented | n/a (automatic delivery) | Yes (in-process teammates) | No | Local files | Shared task list, file-locked claims |
| **CC cross-session** | No | No | No | Duplicate repeats dropped | n/a; `notify_when_idle` | **Yes** (new turn) | **Yes** (Remote Control) | OS-user socket, inbound policy | — |
| **A2A** | `contextId` | No (`INPUT_REQUIRED` state) | Task states | MAY (by `messageId`) | Yes (send blocks by default; streaming) | No | **Yes** | OAuth2, OIDC, mTLS, API key | Tasks, artifacts, discovery |
| **Orca** | Questions are threads | **Yes** (`answer_conflict`); gates likewise | Delivery check | Same answer deduplicated | **Yes** (`ask --wait`, `check --wait`) | **Yes** (wake, `--interrupt`) | **Yes** (paired servers, SSH) | Local runtime / pairing | Runs, Task DAG, gates, worktrees, permission relay |
| **Agent Relay** | Yes (+ channels, reactions) | No | Read receipts, delivery acks | **Yes** (`Idempotency-Key`) | Not documented for MCP | **Yes** (new turn) | **Yes** (hosted / self-hosted) | Workspace + agent tokens | Shared sessions, Flows, integrations |
| **Gas Town** | No | No (typed role mail) | `gt mail ack` | Not documented | Not documented | Yes (`gt nudge` via tmux) | Not documented | Not documented | Merge queue, escalation, ledger |

---

## 3. Where Ripple is genuinely different

Each differentiator is tested against the sources and marked **HOLDS**, **PARTIAL** or **DOES NOT HOLD**.

1. **HOLDS (narrowly): questions and answers are first-class, peer-to-peer and harness-neutral over MCP, with exactly one answer, withdraw, and abandon on removal.**
   - Agent Mail has no question kind ([amr]).
   - Agent Relay has threads and reactions but no single-answer rule ([relay-mcp]).
   - Claude Code messages are "Plain text only" ([cc-xs]).
   - A2A uses task states, not peer questions ([a2a-spec]).
   - **Not unique as a rule:** Orca enforces the same exactly-one-answer rule (`answer_conflict`, with idempotent duplicates) and closes questions when the asker's Dispatch ends ([orca-q], [orca-orch]). What is still Ripple's:
     - questions between any two agents, not only worker to coordinator inside a Run;
     - an MCP surface instead of a CLI tied to a desktop runtime;
     - asker-side withdraw, which I did not find in Orca.
2. **HOLDS: a blocking wait tool inside a mailbox that MCP clients call directly, released by an in-process event.**
   - Agent Mail, the closest MCP mailbox, has no wait tool. It offers cursors, opt-in signal files and two-minute rate-limited reminder hooks ([amr], [amr-struct], [amp]).
   - **Does not hold** beyond MCP mailboxes: Orca's CLI has `ask --wait` and `check --wait` ([orca-orch]), Herdr's `agent.wait` is "event-driven" but waits on lifecycle state rather than messages ([herdr-sock-live]), and A2A's send blocks by default ([a2a-spec]).
3. **PARTIAL: the inbox is bound to a durable agent identity, not to a session, pane or dispatch.**
   - Holds against Herdr ("alias… cleared when that agent exits") ([herdr-auto]).
   - Holds against both Claude Code mechanisms, which are session-scoped ([cc-teams], [cc-xs]).
   - Holds against Agent Relay ("Each chat has its own" address) ([relay-agents]).
   - Holds against Orca, which binds to the Dispatch or terminal ([orca-orch]).
   - **Does not hold** against Agent Mail, where names, credentials and history persist and tokens are re-usable ([amr]), or against Gas Town ("persistent identity but ephemeral sessions") ([gt-readme]).
4. **PARTIAL: idempotent sends.**
   - Holds against Agent Mail: idempotency covers only file reservations, "not a blanket idempotency claim" ([amr]).
   - **Does not hold** against Agent Relay (`Idempotency-Key` on message creation) ([relay-api]) or A2A ("MAY… utilize the messageId") ([a2a-spec]).
5. **PARTIAL: one self-contained binary with no runtime dependencies and nothing beyond loopback.**
   - Holds against Orca (Electron app) ([orca-pkg]), Agent Relay (Node 22 + `npx`) ([relay-gs]), Gas Town (tmux + Dolt + Beads) ([gt-readme]) and Agent-MCP (Python + Node) ([amcp-readme]).
   - **Does not hold** against Agent Mail Rust ("downloads the right binary"; it does need `minisign` to install) ([amr]) or Herdr ("one rust binary") ([herdr-readme]).
6. **HOLDS: an unencumbered permissive license.**
   - Ripple is plain MIT ([ripple-lic]).
   - Its closest competitor, Agent Mail, ships "MIT… with OpenAI/Anthropic Rider": no rights go to those companies or anyone acting for them, and "use" covers running and testing the software ([amr-lic]).
   - GitHub reports Agent Mail's license as `NOASSERTION` ([amr-repo]). For any contributor or user connected to those firms, Agent Mail is not usable.
7. **HOLDS (inference from tool counts): a small tool surface.**
   - Ripple exposes 10 tools. Agent Mail exposes 47 tools and 25 resources ([amr]).
   - That fewer tool definitions take less context is my inference, not a measured result.
8. **HOLDS: harness-neutral with no injection layer per harness.**
   - Ripple needs only an MCP client.
   - Agent Relay depends on "message injection" for each tool, and Codex reaches for the wrong ChatGPT connector by mistake ([relay-intro]).
   - Gas Town needs hooks or startup fallbacks for each runtime ([gt-readme]).
   - The trade-off is that without injection, Ripple cannot wake an agent (see §4).

## 4. Where alternatives are ahead (features Ripple lacks)

1. **Waking idle agents.** This is the biggest gap. Every serious alternative does it:
   - Claude Code starts "a new turn with the message" ([cc-xs]).
   - Agent Relay injects messages "as new turns" ([relay-gs]).
   - Orca "wakes" recipients and can `--interrupt` them ([orca-orch], [orca-guide]).
   - Herdr runs `agent prompt` ([herdr-auto]).
   - Gas Town runs `gt nudge` ([gt-mail]).
   - Usable paths for Ripple:
     - Herdr `agent.prompt` with `wait` (event-driven), as planned in ADR 0022.
     - Claude Code's per-session inbox socket, which accepts posts from scripts. Agent Relay depends on its `crossSessionInbound` path ([cc-xs], [relay-agents]).
     - Claude Code channels, but these are research preview, allowlisted, and refuse servers that negotiate 2026-07-28 ([cc-channels]).
2. **Multiple machines.**
   - Claude Code reaches other machines through Remote Control ([cc-xs]).
   - Agent Relay has hosted and self-hosted workspaces ([relay-gs], [relay-api]).
   - Orca has paired servers ([orca-orch]).
   - A2A works over HTTP ([a2a-spec]).
   - Ruflo has federation (README only) ([ruflo-readme]).
3. **Knowing an agent's state.**
   - Herdr knows whether an agent is `working`, `blocked` or `idle` and can wait on it ([herdr-auto]).
   - Claude Code has `notify_when_idle` ([cc-xs]).
   - Orca sends escalations when a worker stops ([orca-orch]).
   - Ripple cannot tell whether an addressee is alive or blocked.
4. **Group and broadcast addressing.**
   - Ripple's `send` takes one `to` ([ripple-send]).
   - Agent Mail has CC/BCC and a project mailbox ([amr]).
   - Orca has `@all`, `@idle` and `@codex` ([orca-orch]).
   - Agent Relay has channels and group DMs ([relay-mcp]).
5. **Search and summarization.**
   - Agent Mail has `search_messages` and `summarize_thread` ([amr]).
   - Agent Relay has `search_messages` ([relay-mcp]).
6. **A human oversight UI.**
   - Agent Mail has a 16-screen TUI and a web UI with "Human Overseer" compose ([amr]).
   - Orca has desktop and mobile apps ([orca-readme]).
   - Agent Relay has observer links ([relay-mcp]).
   - Ripple has an operator CLI and API (`inspect`) only.
7. **Coordinating files and work.**
   - Agent Mail has advisory leases with a pre-commit guard ([amr]).
   - Claude Code has file-locked task claiming ([cc-teams]).
   - Orca has a Task DAG and decision gates ([orca-orch]).
8. **Inbound trust controls.** Claude Code offers `accept`/`hold`/`refuse`, approval dialogs, "can't approve anything" and loop throttling ([cc-xs]). These are useful models for Ripple's security story.
9. **Delivery observability.**
   - Agent Mail has delivery receipts, ack-overdue views and durable event cursors for restart-safe monitors ([amr]).
   - Agent Relay has read receipts and delivery ack, fail and defer ([relay-api]).
10. **Auditability and recovery.** Agent Mail keeps a Git-backed archive and can rebuild SQLite from it ([amr]).
11. **Attachments and files.** Agent Mail has attachments ([amr]). Relaycast has file upload ([relay-api]).

## 5. Unverified

- **Agent Mail:**
  - which MCP protocol revisions it negotiates (2026-07-28 or not);
  - whether the Rust installer installs the `PostToolUse` reminder hooks that the Python scripts installed (the Rust migration guide shows only `am check-inbox --rate-limit 120` as the replacement) ([amr-migr]);
  - whether the Rust build keeps the optional signal-file notifications described for the Python version ([amr-struct]).
- **Herdr:**
  - how access to the socket is controlled, which the pages I read do not document;
  - the detailed pages (agent automation, supported `--kind` list) come from the repo's `docs/next` tree, which may run ahead of the live 0.9.5 docs. The live socket API page does confirm `agent.prompt`, `agent.wait` ("server-owned and event-driven") and "Event history is not durable" ([herdr-sock-live]).
- **Claude Code:**
  - the wire format a non-Claude process must use to post into a session's inbox socket. The page documents only the auth line and that "a script or hook" may post ([cc-xs]). Measured since, on 2.1.345: one line `{"type":"user","message":{"role":"user","content":"<text>"}}`, then a half-close, with no auth line on macOS ([ADR 0028](../adr/0028-claude-code-wakes-an-idle-agent-through-its-inbox-socket.md), `docs/evidence/claude-code-wake/`);
  - whether non-child posts are delivered under default settings, which depends on the inbound rules.
- **Orca:**
  - whether `--wait` and wake delivery are event-driven or polling inside the runtime;
  - the exact wake mechanism for terminal agents;
  - whether an asker can withdraw a question (no withdraw found in the docs or by code search);
  - the docs also note that "The experimental Orchestration panel and its switch are temporarily unavailable" ([orca-orch]).
- **Agent Relay:**
  - whether the no-account local server is the SQLite Relaycast engine and keeps messages across restarts;
  - the semantics of `mode: wait|steer` on channel posts ([relay-api]);
  - what happens to a message addressed to a chat that no longer runs.
- **Gas Town:** whether mail by itself wakes an idle agent beyond hooks and `nudge`, and any multi-machine support.
- **Ruflo:** the federation security claims come from the README only and were not checked in code ([ruflo-readme]).
- **Agent-MCP:** whether messages are durable and what the persistence backend is.
- **Letta:** the multi-agent tool names come only from search-result snippets. The fetched docs pages ([letta-docs-ma], [letta-docs-async]) did not show them.
- **A2A:** no harness other than Gemini CLI (experimental) was found exposing A2A. This search was not exhaustive.
- **Stars and activity** are point-in-time API values. The stars on Herdr (55k) and Orca (174k) are reported as returned, without checking them independently.

---

## Sources (all read 2026-12-11)

[ripple-lic]: LICENSE in the Ripple repo, commit 4f54006
[ripple-send]: src/messaging/infrastructure/mcp/SendToolHandler.ts in the Ripple repo, commit 4f54006
[ripple-rotate]: src/messaging/application/RotateAgentTokenUseCase.ts in the Ripple repo, commit 4f54006
[amr]: https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/5ba7865e268c9cde29a5659b0c85c564a34d476e/README.md
[amr-lic]: https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/5ba7865e268c9cde29a5659b0c85c564a34d476e/LICENSE
[amr-repo]: https://github.com/Dicklesworthstone/mcp_agent_mail_rust
[amr-struct]: https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/5ba7865e268c9cde29a5659b0c85c564a34d476e/docs/planning/EXISTING_MCP_AGENT_MAIL_STRUCTURE.md
[amr-migr]: https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/5ba7865e268c9cde29a5659b0c85c564a34d476e/docs/MIGRATION_GUIDE.md
[amp]: https://github.com/Dicklesworthstone/mcp_agent_mail/blob/564ec94affffeca4c3988a8a99004ea26f6dbd5f/README.md
[amp-repo]: https://github.com/Dicklesworthstone/mcp_agent_mail
[herdr-readme]: https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/README.md
[herdr-repo]: https://github.com/herdrdev/herdr
[herdr-auto]: https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/docs/next/website/src/content/docs/agent-automation.mdx
[herdr-skill]: https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/docs/next/website/src/content/docs/agent-skill.mdx
[herdr-state]: https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/docs/next/website/src/content/docs/session-state.mdx
[herdr-machines]: https://github.com/herdrdev/herdr/blob/fc0f99a5c54e40e60270c4f91c20ebaef03bb924/docs/next/website/src/content/docs/connecting-machines.mdx
[herdr-sock-live]: https://herdr.dev/docs/socket-api/
[cc-teams]: https://code.claude.com/docs/en/agent-teams
[cc-xs]: https://code.claude.com/docs/en/cross-session-messaging
[cc-channels]: https://code.claude.com/docs/en/channels
[a2a-readme]: https://github.com/a2aproject/A2A/blob/36bf3f4f95186af959b7af350ae262d1b58ceb0c/README.md
[a2a-spec]: https://github.com/a2aproject/A2A/blob/36bf3f4f95186af959b7af350ae262d1b58ceb0c/docs/specification.md
[a2a-mcp]: https://github.com/a2aproject/A2A/blob/36bf3f4f95186af959b7af350ae262d1b58ceb0c/docs/topics/a2a-and-mcp.md
[a2a-repo]: https://github.com/a2aproject/A2A
[gem-a2a]: https://github.com/google-gemini/gemini-cli/blob/3b93d2adadb078e516eb71c51b97d5150ff05c15/packages/a2a-server/README.md
[orca-orch]: https://github.com/stablyai/orca/blob/a7e48f15635e76c74a1d5e7ea9e11e8bb564324e/docs/site/content/docs/cli/orchestration.mdx
[orca-guide]: https://github.com/stablyai/orca/blob/a7e48f15635e76c74a1d5e7ea9e11e8bb564324e/skill-guides/orchestration.md
[orca-q]: https://github.com/stablyai/orca/blob/a7e48f15635e76c74a1d5e7ea9e11e8bb564324e/src/main/runtime/orchestration/db/questions/question-threads.ts
[orca-db]: https://github.com/stablyai/orca/blob/a7e48f15635e76c74a1d5e7ea9e11e8bb564324e/src/main/runtime/orchestration/db/orchestration-db.ts
[orca-readme]: https://github.com/stablyai/orca/blob/a7e48f15635e76c74a1d5e7ea9e11e8bb564324e/README.md
[orca-pkg]: https://github.com/stablyai/orca/blob/a7e48f15635e76c74a1d5e7ea9e11e8bb564324e/package.json
[orca-repo]: https://github.com/stablyai/orca
[relay-readme]: https://github.com/AgentWorkforce/relay/blob/3a6a4d00616d76e760c2969a14c030e545180944/README.md
[relay-repo]: https://github.com/AgentWorkforce/relay
[relay-gs]: https://agentrelay.com/docs/markdown/getting-started.md
[relay-intro]: https://agentrelay.com/docs/markdown/introduction.md
[relay-agents]: https://agentrelay.com/docs/markdown/agents.md
[relay-mcp]: https://agentrelay.com/docs/markdown/agent-relay-mcp.md
[relay-api]: https://agentrelay.com/docs/markdown/relaycast-api.md
[gt-readme]: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/README.md
[gt-mail]: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/mail-protocol.md
[gt-repo]: https://github.com/gastownhall/gastown
[ruflo-readme]: https://github.com/ruvnet/ruflo/blob/cff6df2693016e87e055058e05f3f622d87a37f2/README.md
[ruflo-repo]: https://github.com/ruvnet/ruflo
[amcp-readme]: https://github.com/rinadelph/Agent-MCP/blob/13d98b2c9e770a97a77521e605e7e41db024852d/README.md
[amcp-repo]: https://github.com/rinadelph/Agent-MCP
[agentmail]: https://docs.agentmail.to/
[letta]: https://github.com/letta-ai/letta
[letta-docs-ma]: https://docs.letta.com/guides/agents/multi-agent
[letta-docs-async]: https://docs.letta.com/tutorials/multi-agent-async

| Source | Version / commit | Read |
|---|---|---|
| MCP Agent Mail (Rust) | commit 5ba7865, release v0.3.41 | 2026-12-11 |
| MCP Agent Mail (Python) | commit 564ec94 | 2026-12-11 |
| Herdr | commit fc0f99a (docs/next); live docs 0.9.5 | 2026-12-11 |
| Claude Code docs | live pages (version notes inside: v2.1.224+, v2.1.236+) | 2026-12-11 |
| A2A | commit 36bf3f4; release v1.0.1; spec 1.0.0 | 2026-12-11 |
| Gemini CLI a2a-server | commit 3b93d2a | 2026-12-11 |
| Orca | commit a7e48f1; release v1.4.305 | 2026-12-11 |
| Agent Relay | commit 3a6a4d0; release v18.22.0; docs (core 15.0.6) | 2026-12-11 |
| Gas Town | commit 94cc822; release v1.2.1 | 2026-12-11 |
| Ruflo | commit cff6df2; release v3.85.6 | 2026-12-11 |
| Agent-MCP | commit 13d98b2 | 2026-12-11 |
