# Architecture overview

This page ties Ripple's decision records together for whoever builds it. It covers what runs, which modules hold the code, how a request travels, where the state lives, and which seams keep a later deployment over several machines open. Each fact a record decides is summed up here and links to that record. Where they differ, the record is right and this page is out of date.

## Components

```text
 Harness session (Claude Code, OpenCode, ...)        Operator's shell
   │  MCP over Streamable HTTP, both protocol eras     │  ripple agent ... / ripple inspect ...
   │  Authorization: Bearer rpl_...                    │  HTTP and JSON, operator credential
   ▼                                                   ▼
 ┌────────────────────────── ripple serve: the daemon ──────────────────────────┐
 │   /mcp: MCP endpoint, ten tools            /operator/: operator API          │
 │          │                                         │                         │
 │          └─────────── messaging use cases ─────────┘                         │
 │                                 │                                            │
 │     repositories · Transaction · Clock · NewsSignal · Notifier (silent)      │
 │                                 │                                            │
 │              ripple.db: SQLite in WAL mode, held exclusively                 │
 └──────────────────────────────────────────────────────────────────────────────┘

 ripple skill install | print  ──▶  ~/.agents/skills/ripple/, ~/.claude/skills/ripple/
```

- **The `ripple` binary** contains every component on this page: one executable per OS and architecture ([ADR 0003](../adr/0003-typescript-compiled-with-bun.md), [ADR 0011](../adr/0011-releases-are-built-on-one-linux-runner.md)).
- **The daemon**, `ripple serve`, owns the store and runs every use case ([ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md)). It serves agents at `/mcp` and the operator at `/operator/`, on one loopback listener, port 7475 by default ([ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md)).
- **Harnesses** are MCP clients of `/mcp`. Each agent's harness configuration holds the URL and that agent's token ([ADR 0001](../adr/0001-messages-are-addressed-to-agents.md), [ADR 0002](../adr/0002-agents-prove-identity-with-a-bearer-token.md)).
- **The CLI** is the same binary run with an operator command. It is an HTTP client of the daemon and never opens the store ([ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md)).
- **The skill** is embedded in the binary. `ripple skill install` writes it to the harnesses' skill folders and needs no daemon ([ADR 0007](../adr/0007-the-agent-skill-ships-inside-the-binary.md)).
- **Notifier adapters** run inside the daemon, behind the `Notifier` port. In this version the port is bound to an adapter that does nothing ([ADR 0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md)).

## Modules

```text
src/
├── main.ts                    # entry point: reads the command line and runs one command
├── messaging/                 # agents, messages, questions, conversations and news
│   ├── domain/
│   │   ├── entities/          # Agent, Message
│   │   ├── value-objects/     # AgentName, Address, AgentToken, Kind, Body, IdempotencyKey, ...
│   │   ├── services/          # unreadBatch.ts: the batch that read and wait both return
│   │   └── repositories/      # AgentRepository, MessageRepository, each with its InMemory implementation
│   ├── application/           # the use cases, NewsAnnouncementService
│   │   └── ports/             # NewsSignal, Notifier
│   ├── infrastructure/
│   │   ├── adapters/          # SqliteAgentRepository, SqliteMessageRepository, InProcessNewsSignal, SilentNotifier
│   │   ├── mcp/               # McpEndpoint, and one handler per tool
│   │   ├── operator/          # OperatorController: the /operator/ routes
│   │   └── cli/               # ripple agent and ripple inspect, as clients of the operator API
│   └── tests/                 # unit/, integration/, e2e/
├── skill/
│   ├── infrastructure/cli/    # ripple skill install | print
│   └── tests/
└── shared/
    ├── domain/                # DomainError, Maybe
    ├── application/ports/     # Clock, Transaction
    ├── infrastructure/
    │   ├── factory.ts         # the composition root
    │   ├── SystemClock.ts
    │   ├── sqlite/            # opening the store, migrations.ts, SqliteTransaction
    │   ├── daemon/            # ripple serve: the listener, its routes, startup and stop
    │   └── cli/               # argument parsing, DaemonClient, exit codes
    └── tests/
```

- **One business module, `messaging`.** Agents and messages share a module because every operation on an agent changes messaging state in the same transaction. Removing an agent abandons its pending questions ([ADR 0006](../adr/0006-only-questions-carry-an-obligation.md)). Rotating its token or removing it ends its waits ([ADR 0008](../adr/0008-agents-learn-of-news-by-waiting.md)). Sending checks that the recipient is an active agent ([ADR 0001](../adr/0001-messages-are-addressed-to-agents.md)). Split into `agents` and `messages`, each module would import the other's repository and ports, and no seam between them varies on its own. The identity seam that can vary later, another credential or a remote daemon, is the `AgentRepository` and the authentication at the MCP endpoint.
- **`skill`** has only an infrastructure layer. The skill is a file embedded at build time, and its two commands write it to disk or print it.
- **`shared`** holds the scaffolding every module uses and the infrastructure of the process: the composition root, the store, the daemon and the command-line plumbing.
- **Layers** sit directly under each module, where the Biome overrides check the direction of imports ([ADR 0010](../adr/0010-bun-is-the-whole-toolchain.md)). The domain and application layers import no package and no Bun API ([ADR 0003](../adr/0003-typescript-compiled-with-bun.md)).
- **The composition root** is `src/shared/infrastructure/factory.ts`. `src/main.ts` stays thin: it picks the command and asks the factory for what that command needs. The daemon's object graph (SQLite repositories, `SqliteTransaction`, `SystemClock`, `InProcessNewsSignal`, `SilentNotifier`) is built only by `ripple serve`. An operator command only builds a `DaemonClient`.

## Use cases and ports

Each use case has one `execute`. The tools call theirs from the MCP endpoint, and the `ripple` commands call theirs through the operator API, which runs them in the daemon.

| Use case | Called by |
| --- | --- |
| `AddAgentUseCase` | `ripple agent add` |
| `RotateAgentTokenUseCase` | `ripple agent rotate` |
| `RemoveAgentUseCase` | `ripple agent remove` |
| `ListAgentsUseCase` | `ripple agent list`, the `agents` tool |
| `AuthenticateAgentUseCase` | the MCP endpoint, on every request |
| `SendMessageUseCase` | `send` |
| `ReplyToMessageUseCase` | `reply` |
| `ListInboxUseCase` | `inbox`, `ripple inspect inbox` |
| `ReadMessagesUseCase` | `read` |
| `AcknowledgeMessagesUseCase` | `acknowledge` |
| `ListQuestionsUseCase` | `questions` |
| `WithdrawQuestionUseCase` | `withdraw` |
| `ListConversationsUseCase` | `conversations` |
| `ListConversationMessagesUseCase` | `conversations` given a conversation |
| `WaitForNewsUseCase` | `wait` |
| `ShowMessageUseCase` | `ripple inspect message` |
| `CountNewsUseCase` | the first notifier adapter that needs news counts. It is not built before that adapter ([ADR 0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md)). |

Every use case:

- does all its store work in one `Transaction.run`, and checks every rule before its first write ([ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md));
- takes primitives and returns primitives or plain data, never an entity;
- gives news, if it gives any, only after its commit, through `NewsAnnouncementService.announce(agents)`. The service raises `NewsSignal` for those agents and calls `Notifier.notify` for each one that had no live wait ([ADR 0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md)). Send and reply announce to the recipient, withdraw to the question's recipient, and remove to the other agent of each question it abandons. Rotating a token or removing an agent also raises the signal for that agent, to end its waits. That is not news, so nobody is notified.

The authorization rules live in the use cases: an agent reads, acknowledges, withdraws and lists only what it may (ADRs [0004](../adr/0004-messages-stay-open-until-acknowledged.md) and [0006](../adr/0006-only-questions-carry-an-obligation.md)). An adapter decides only whose request it is. The MCP endpoint passes the authenticated agent. An operator route passes the agent or message the operator named.

| Port | Where | Contract | Adapters |
| --- | --- | --- | --- |
| `AgentRepository` | `messaging/domain/repositories` | Agents by name, by token hash, and all of them. Removed agents stay, so a name is never reissued. | `InMemoryAgentRepository` (reference), `SqliteAgentRepository` |
| `MessageRepository` | `messaging/domain/repositories` | A message by id, or by sender and idempotency key. Also an agent's open messages, its unread messages, its pending questions, its untold abandonments, its conversations, and the messages of one conversation. Every list is in commit order. | `InMemoryMessageRepository` (reference), `SqliteMessageRepository` |
| `Transaction` | `shared/application/ports` | `run(work)` runs one work at a time, commits when it resolves and rolls back when it rejects. | `SqliteTransaction`; a stub that runs the work in use-case tests |
| `Clock` | `shared/application/ports` | `now()` | `SystemClock`; a stub in tests |
| `NewsSignal` | `messaging/application/ports` | `raise(agents)`; `next(agent, deadline, abort)`, which resolves on a raise for that agent, at the deadline, or on the abort; `isWaiting(agent)`. It carries no data ([ADR 0008](../adr/0008-agents-learn-of-news-by-waiting.md)). | `InProcessNewsSignal`, which does no I/O, so the tests of `WaitForNewsUseCase` use it as it is |
| `Notifier` | `messaging/application/ports` | `notify(agent)` returns at once and never fails the use case ([ADR 0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md)). | `SilentNotifier` |

## Agent tools

The full contract is [ADR 0014](../adr/0014-agents-use-ripple-through-ten-mcp-tools.md). Arguments and results are left to Wire format and versioning (below).

| Tool | What it does | Use case |
| --- | --- | --- |
| `agents` | Says which agent you are and lists every agent with its status. | `ListAgentsUseCase` |
| `send` | Starts a conversation with a note, a question or a result. | `SendMessageUseCase` |
| `reply` | Replies to a message you received and acknowledges it. An answer settles a pending question. | `ReplyToMessageUseCase` |
| `inbox` | Lists your open messages without content. | `ListInboxUseCase` |
| `read` | Returns messages' content and marks yours read. Without ids, your oldest unread batch. | `ReadMessagesUseCase` |
| `acknowledge` | Marks messages you received as handled. | `AcknowledgeMessagesUseCase` |
| `questions` | Lists the pending questions you owe and those you asked. | `ListQuestionsUseCase` |
| `withdraw` | Abandons a pending question you asked. | `WithdrawQuestionUseCase` |
| `conversations` | Lists your conversations, or the messages of one. | `ListConversationsUseCase`, `ListConversationMessagesUseCase` |
| `wait` | Returns your news, waiting for it up to `timeout_seconds`. | `WaitForNewsUseCase` |

The MCP server instructions only point to the skill ([ADR 0007](../adr/0007-the-agent-skill-ships-inside-the-binary.md)).

## Commands

The rules behind these commands are in [ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md). Exit codes: 0 done, 1 refused or failed, 2 usage error, 3 daemon unreachable.

| Command | What it does | Reaches |
| --- | --- | --- |
| `ripple serve [--port <n>] [--data-dir <path>]` | Runs the daemon in the foreground until SIGINT or SIGTERM. | the store |
| `ripple agent add <name>` | Registers an agent and prints its token alone on stdout. | the daemon |
| `ripple agent rotate <name>` | Prints a new token. The old one stops working at once. | the daemon |
| `ripple agent remove <name>` | Revokes the token and abandons the agent's pending questions. Its messages are kept. | the daemon |
| `ripple agent list` | Lists the agents with their status. | the daemon |
| `ripple inspect inbox <agent>` | Lists an agent's open messages without content. Changes nothing. | the daemon |
| `ripple inspect message <id>` | Shows one message with its content and states. Changes nothing. | the daemon |
| `ripple skill install [--dir <path>]...` | Writes the embedded skill ([ADR 0007](../adr/0007-the-agent-skill-ships-inside-the-binary.md)). | the file system |
| `ripple skill print` | Writes the skill to stdout. | nothing |
| `ripple --version`, `ripple --help` | Prints the version, or the usage. | nothing |

No command acts as an agent in this version. A later one for a hook or a background waiter reads `RIPPLE_TOKEN` and calls the `/mcp` tools as an MCP client.

## Request paths

### `send`

1. The harness posts a `tools/call` for `send` to `/mcp`, with the agent's token in `Authorization`.
2. The listener checks the request's `Host` and `Origin` (Local security model of the daemon) and turns off Bun's idle timeout for it ([ADR 0003](../adr/0003-typescript-compiled-with-bun.md)).
3. The MCP endpoint resolves the token through `AuthenticateAgentUseCase`. A missing, unknown or revoked token is refused before any tool runs.
4. The `send` handler checks the types of the arguments and calls `SendMessageUseCase`, with the authenticated agent as sender.
5. In one `Transaction.run`, the use case first looks up the sender's idempotency key. A replay returns the first receipt ([ADR 0005](../adr/0005-retries-are-recognised-by-an-idempotency-key.md)). Otherwise the recipient must be an active agent other than the sender, and the kind must be one that starts a conversation. Then the message is saved and numbered.
6. The commit returns with `synchronous = FULL`. Only now has the send succeeded ([ADR 0004](../adr/0004-messages-stay-open-until-acknowledged.md)).
7. `NewsAnnouncementService` raises the signal for the recipient, and every live wait of the recipient reads the store again. If it had no live wait, `Notifier.notify` runs, which does nothing in this version.
8. The handler returns the receipt as the tool result. A `DomainError` becomes a tool error with its code (Wire format and versioning).

### `wait`

1. Steps 1 to 4 of `send`, with `timeout_seconds` from 0 to 600, 50 by default ([ADR 0008](../adr/0008-agents-learn-of-news-by-waiting.md)).
2. `WaitForNewsUseCase` subscribes with `NewsSignal.next(agent, deadline, abort)` before it reads, so a raise between the read and the subscription is not lost.
3. In one `Transaction.run`, it checks that the token the call came with is still its agent's valid token. It then selects up to 10 unread messages within 50,000 characters, always at least one, and every untold abandonment. It marks them read and told, and counts the unread messages left.
4. With news, it returns them. Without, it waits for the subscription to resolve:
   - a raise sends it back to step 2;
   - the deadline returns the no-news result;
   - the client's abort ends it, with nothing changed.
5. Rotating the agent's token or removing the agent raises its signal. Step 3 then fails the token check, and the wait ends with the refusal its next call would get. A graceful stop ends every wait with the no-news result.

## Persistence

[ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md) holds the decision. In short:

- **One file**, `ripple.db`, in the data directory, opened only by the daemon, with `locking_mode = EXCLUSIVE`, `journal_mode = WAL`, `synchronous = FULL` and `foreign_keys = ON`.
- **Schema.** One ordered list of forward-only migrations in `shared/infrastructure/sqlite/migrations.ts`, counted in `PRAGMA user_version`. They run at startup, each in its own transaction, before the daemon listens. A store newer than the binary is refused. The tables are owned by their repository adapters: agents with their token hashes, and messages with their recipient state, question state and idempotency key.
- **Transactions.** One per operation, run one at a time on the daemon's single connection. Reads use one too.
- **Order.** A message gets its number at insert, from a counter that only grows. Since transactions run one at a time, that is commit order. The message id is a different value, unique forever (Wire format and versioning).
- **Nothing is deleted** in this version ([ADR 0004](../adr/0004-messages-stay-open-until-acknowledged.md)).

## Daemon lifecycle

[ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md) holds the decision. In short:

- **Start.** The operator runs `ripple serve`, before any agent session starts. Nothing starts it implicitly. To keep it running, use a terminal, a multiplexer pane, or a launchd or systemd user service that the setup docs show.
- **Startup order.** It creates the data directory, opens the store exclusively, runs the migrations, listens, then prints its version, MCP URL and data directory on stderr. Another daemon on the same data directory, or a port already in use, makes it exit 1.
- **Defaults.** Port 7475 (`--port`, `RIPPLE_PORT`; 0 takes a free port). Data directory `$XDG_DATA_HOME/ripple`, by default `~/.local/share/ripple`, on Linux and macOS, and `%LOCALAPPDATA%\ripple` on Windows (`--data-dir`, `RIPPLE_DATA_DIR`). The harness URL is `http://127.0.0.1:7475/mcp`.
- **Stop.** On SIGINT or SIGTERM it stops accepting requests and ends every wait with the no-news result. It then lets running requests finish, closes the store and exits 0. After a crash the next start finds every committed change.
- **Down.** A CLI command fails with exit code 3 and tells the operator to run `ripple serve`. A harness session cannot connect the `ripple` MCP server, and the skill tells its agent to ask the operator.
- **Upgrade.** Stop the daemon, replace the binary, start it again so that it migrates the store, then run `ripple skill install`.

## Seams for a later deployment over several machines

This version builds no distribution. It keeps the seams that let a later one arrive mostly as new ports and adapters, without reshaping the use cases.

- **Addresses are strings with `@` reserved** ([ADR 0001](../adr/0001-messages-are-addressed-to-agents.md)). A later `name@daemon` resolves in the send use case through a new port. This version refuses it in the `Address` value object.
- **Message ids are not the commit number** (Wire format and versioning), so messages from two daemons can meet.
- **Order is promised only between one sender and one recipient** ([ADR 0004](../adr/0004-messages-stay-open-until-acknowledged.md)), never across daemons.
- **Repositories and `Transaction` are asynchronous ports** ([ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md)), so a networked store is a new pair of adapters.
- **`NewsSignal` is a port.** Several daemon processes on one shared store would wake each other's waits through a cross-process adapter.
- **The CLI reaches the daemon by URL** ([ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md)). Pointing it at another machine is a question of configuration and credentials.
- **A token belongs to the daemon that issued it** ([ADR 0002](../adr/0002-agents-prove-identity-with-a-bearer-token.md)).

Not built: relaying messages between daemons, daemon identities, federated names, and any listener beyond loopback.

## How each part is tested

- **Domain:** value objects and entities, directly.
- **Use cases:** on the in-memory repositories, with stubs or spies for `Clock`, `Transaction`, `Notifier` and, except in the wait tests, `NewsSignal`.
- **SQLite adapters:** the repositories, the migrations and `SqliteTransaction`, against a real file in a temporary directory.
- **End to end:** `ripple serve` runs as a child process on port 0 with a temporary data directory. The CLI commands run as child processes against it. MCP SDK clients call the tools in the 2026-07-28 era and in an `initialize`-era client pinned to 2025-06-18 ([ADR 0003](../adr/0003-typescript-compiled-with-bun.md)).

## Left to later decisions

These sections grow as their tickets close.

### Local security model of the daemon

[Local security model of the daemon](https://github.com/ivanzamarro/ripple/issues/17) decides:

- the `Host` and `Origin` checks on the loopback listener, and whether anything beyond loopback is ever allowed;
- the HTTP answer to a missing, unknown or revoked agent token, given the OAuth fallbacks of OpenCode and goose;
- the operator's credential for `/operator/`, and how the CLI finds it;
- the permissions of the data directory, the store and any file that holds a token, and how token hashes are kept.

### Wire format and versioning

[Wire format and versioning](https://github.com/ivanzamarro/ripple/issues/25) decides:

- the arguments and results of the ten tools, including the fields of a conversation in the `conversations` listing and the result of `wait`;
- the routes and bodies of the operator API;
- the format of message ids, the body limit and the idempotency key's characters;
- a stable code for every refusal, in tool errors and operator responses, and the messages the CLI prints for them;
- how the daemon, the CLI and the skill notice that their versions differ.

## Decision records

- [0001](../adr/0001-messages-are-addressed-to-agents.md) Messages are addressed to agents, not sessions or roles.
- [0002](../adr/0002-agents-prove-identity-with-a-bearer-token.md) Agents prove identity with a per-agent bearer token.
- [0003](../adr/0003-typescript-compiled-with-bun.md) Ripple is written in TypeScript and compiled with Bun.
- [0004](../adr/0004-messages-stay-open-until-acknowledged.md) A message stays open until its recipient acknowledges it.
- [0005](../adr/0005-retries-are-recognised-by-an-idempotency-key.md) A retried send is recognised by its idempotency key.
- [0006](../adr/0006-only-questions-carry-an-obligation.md) Only questions carry an obligation.
- [0007](../adr/0007-the-agent-skill-ships-inside-the-binary.md) The agent skill ships inside the binary.
- [0008](../adr/0008-agents-learn-of-news-by-waiting.md) Agents learn of news by waiting for it.
- [0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md) Waking an idle session is left to notifier adapters.
- [0010](../adr/0010-bun-is-the-whole-toolchain.md) Bun is the whole toolchain, guarded by Biome and strict TypeScript.
- [0011](../adr/0011-releases-are-built-on-one-linux-runner.md) Releases are cut by release-please and built on one Linux runner.
- [0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md) The daemon is the only process that opens the store.
- [0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md) The CLI is a client of a daemon that the operator starts.
- [0014](../adr/0014-agents-use-ripple-through-ten-mcp-tools.md) Agents use Ripple through ten MCP tools.
