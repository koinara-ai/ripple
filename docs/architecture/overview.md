# Architecture overview

This page ties Ripple's decision records together for whoever builds it. It covers what runs, which modules hold the code, how a request travels, where the state lives, how the daemon keeps out callers it does not serve, what travels on the wire, and which seams keep a later deployment over several machines open. Each fact a record decides is summed up here and links to that record. Where they differ, the record is right and this page is out of date.

## Components

```text
 Harness session (Claude Code, OpenCode, ...)        Operator's shell
   │  MCP over Streamable HTTP, both protocol eras     │  ripple agent / hold / inspect / watch
   │  Authorization: Bearer rpl_...                    │  Authorization: Bearer rpo_... (operator token)
   │                                                   │
   │  a session's shell or harness hook: ripple call   │
   │  one 2026-07-28 tools/call, Bearer rpl_...        │
   ▼                                                   ▼
 ┌────────────────────────── ripple serve: the daemon ──────────────────────────┐
 │   /mcp: MCP endpoint, twelve tools         /operator/: operator API          │
 │          │                                         │                         │
 │          └──── messaging use cases, hook gates ─────┘                         │
 │                                 │                                            │
 │  repositories · Transaction · Clock · NewsSignal · Notifier (--wake)         │
 │                                 │                                            │
 │              ripple.db: SQLite in WAL mode, held exclusively                 │
 └──────────────────────────────────────────────────────────────────────────────┘

 ripple skill install | print  ──▶  ~/.agents/skills/ripple/, ~/.claude/skills/ripple/

 ripple wake install omp       ──▶  ~/.omp/agent/extensions/ripple.ts, which holds the news request from inside OMP

 ripple config check | apply   ──▶  reads ripple.toml; apply reaches /operator/ and writes each
                                    agent's harness configuration and the skill copies
```

- **The `ripple` binary** contains every component on this page: one executable per OS and architecture ([ADR 0003](../adr/0003-typescript-compiled-with-bun.md), [ADR 0011](../adr/0011-releases-are-built-on-one-linux-runner.md)).
- **The daemon**, `ripple serve`, owns the store and runs every use case ([ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md)). It serves agents at `/mcp` and the operator at `/operator/`, on one loopback listener, port 7475 by default ([ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md)). Each path takes its own token ([Security](#security)).
- **Harnesses** are MCP clients of `/mcp`. Each agent's harness configuration holds the URL and that agent's token ([ADR 0001](../adr/0001-messages-are-addressed-to-agents.md), [ADR 0002](../adr/0002-agents-prove-identity-with-a-bearer-token.md)).
- **The CLI** is the same binary run with an operator command. It is an HTTP client of the daemon and never opens the store ([ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md)). An operator command proves that it speaks for the operator with the operator token, which it reads from the data directory and sends only to the port that the daemon recorded beside it ([ADR 0016](../adr/0016-the-operator-token-is-a-file-only-its-os-user-can-read.md)). `ripple call` is the one command that acts as an agent instead: it calls `/mcp` with an agent's token from `--token-file` or `RIPPLE_TOKEN`, and reads no operator file ([ADR 0045](../adr/0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md)).
- **The skill** is embedded in the binary. `ripple skill install` writes it to the harnesses' skill folders and needs no daemon ([ADR 0007](../adr/0007-the-agent-skill-ships-inside-the-binary.md)).
- **The OMP extension** is embedded in the binary the same way. `ripple wake install omp` writes it to OMP's extensions folder and needs no daemon. It runs inside each OMP session, never in the daemon: it holds the `news` request as its agent, and starts a turn with the pointer when the session is idle ([ADR 0043](../adr/0043-omp-wakes-an-idle-agent-through-an-extension.md)).
- **The configuration file**, `ripple.toml`, declares the daemon's settings, the agents with their harness configurations, the skill folders and the hooks. `ripple apply` is an operator client of `/operator/` that registers the agents, writes each harness configuration and installs the skill, and `ripple serve --config` takes the daemon's settings and hooks from it ([ADR 0024](../adr/0024-a-ripple-toml-declares-the-setup-and-ripple-apply-converges-to-it.md)).
- **Hooks** run inside the daemon, in the path of every `send` and `reply`, before a message is stored: each message's `send` hooks, then its `deliver` hooks, which may refuse it or hold it for the operator ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). Built-in hooks, the default `loop-guard` among them, run in the same transaction as the write. A command hook runs as a process that reads the message as JSON on stdin, outside any transaction: a send, reply or release whose command hooks match checks every rule in a first transaction, runs the hooks, and checks again and writes in a second. `ripple.toml` declares both kinds in `[[hook]]` tables, a command hook with `run`, an argv array the reader resolves to a program, and `serve --config` runs it in the folder that holds the file. The operator reviews held messages with `ripple hold`, and the hooks a daemon runs with `ripple hook list`.
- **Notifier adapters** run inside the daemon, behind the `Notifier` port, which one adapter implements: `WakeRoutes`, over the wake routes the `wake` list binds, in its order ([ADR 0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md), [ADR 0022](../adr/0022-herdr-wakes-an-idle-agent-with-a-pointer.md)). With no wake path it holds none and does nothing. `ripple serve --wake herdr` (repeatable), or `wake = "herdr"` or `wake = ["herdr", "claude-code"]` under `[daemon]` with `ripple serve --config`, binds the routes: `HerdrNotifier` wakes an idle agent in its Herdr pane (ADR 0022), `ClaudeCodeNotifier` posts the pointer to the inbox socket of the agent's Claude Code session ([ADR 0028](../adr/0028-claude-code-wakes-an-idle-agent-through-its-inbox-socket.md)), `OpenCodeNotifier` queues it in the agent's session on OpenCode's shared service ([ADR 0037](../adr/0037-opencode-wakes-an-idle-agent-through-its-server-api.md)), and `InSessionNotifier` answers the news request that a wake path inside the agent's session holds through the `news` tool ([ADR 0044](../adr/0044-a-wake-path-inside-the-session-holds-a-news-request.md)); `WakeRoutes` hands it each request, as the `NewsRequests` port. Each route learns where the agent lives from headers its MCP requests carry, or, for OpenCode, from the `_meta` of its tool calls, which `McpEndpoint` hands to every route before the tool runs, only while the call's token is still the agent's (`RecordDeliveryHintUseCase`); each keeps them in memory as delivery hints that the latest request (or tool call) replaces or clears, and says whether it `reaches` the agent. For each news, `WakeRoutes` notifies the first route in `wake` order that reaches the agent, and no other.

## Modules

```text
src/
├── main.ts                    # entry point: reads the command line and runs one command
├── messaging/                 # agents, messages, questions, conversations and news
│   ├── domain/
│   │   ├── entities/          # Agent, Message, Send, Conversation, Refusal
│   │   ├── value-objects/     # AgentName, Address, Reach, Contacts, AgentToken, MessageId, Kind, Body, IdempotencyKey, ..., and for hooks HookSet, Hook, HookName, AgentPattern, Rate, Reason, GateState, HookReport
│   │   ├── services/          # unreadBatch.ts: the batch that read and wait both return; messagePage.ts: a page of a listing and its next cursor; hookVerdict.ts: a command hook's report as a verdict, and an audit hook's as its failure; passage.ts: how a message came through its gates
│   │   └── repositories/      # AgentRepository, ContactRepository, MessageRepository, RefusalRepository, each with its InMemory implementation
│   ├── application/           # the use cases, NewsService, AuditService, CommittedChanges, AuditEventDto, HookGateService, HeldMessageLookupService, AgentLookupService, MessageLookupService, ReachLookupService, AgentMapper, MessageMapper, ConversationMapper
│   │   └── ports/             # NewsSignal, Notifier, NewsRequests, CommandHooks, AuditEvents
│   ├── infrastructure/
│   │   ├── MessagingFactory.ts # every messaging use case, built from the ports it is given
│   │   ├── adapters/          # SqliteAgentRepository, SqliteContactRepository, SqliteMessageRepository, SqliteRefusalRepository, InProcessNewsSignal, BunCommandHooks, QueuedAuditEvents
│   │   ├── mcp/               # McpEndpoint, and one handler per tool
│   │   ├── operator/          # OperatorController: the /operator/ routes, behind the operator token
│   │   └── cli/               # ripple agent, ripple hold, ripple hook, ripple inspect, ripple waiting and ripple watch, as clients of the operator API; ripple call (CallCommandHandler, agentTokenSource), a client of /mcp as an agent
│   └── tests/                 # unit/, integration/, e2e/
├── configuration/             # ripple.toml and ripple apply (ADR 0024)
│   ├── domain/
│   │   ├── value-objects/     # DeclaredAgent, Harness, RegisteredAgent, HarnessConfigurationState, Step, Problem, Plan
│   │   └── services/          # plan.ts: what an apply changes; sameFile.ts: when two paths name one file
│   ├── application/           # PlanConfigurationUseCase, ApplyConfigurationUseCase, ConfigurationPlanningService
│   │   └── ports/             # AgentRegistry, HarnessConfigurations, WakeEntries, SkillCopies
│   ├── infrastructure/
│   │   ├── file/              # ripple.schema.json, TomlDocument, schemaViolations, repeatedDeclarations, parseConfiguration, ConfigurationFile
│   │   ├── adapters/          # OperatorAgentRegistry, FileHarnessConfigurations
│   │   └── cli/               # ripple config check and ripple apply
│   └── tests/
├── wake/                      # one folder per way to wake an idle agent, and the OMP extension
│   ├── infrastructure/
│   │   ├── WakeKind.ts        # what every wake kind offers: its entry additions (WakeEntries) and bind()
│   │   ├── wakeKinds.ts       # the kind of each wake value
│   │   ├── WakeRoute.ts       # what a bound kind offers the composite: reaches, notify, recordHint, recordToolCall, close
│   │   ├── WakeRoutes.ts      # the one Notifier: the first route in wake order that reaches the agent
│   │   ├── NewsPointer.ts     # the one line every notifier delivers
│   │   ├── NewsCount.ts, CountNews.ts # the count a notifier reads, which the composition root passes
│   │   ├── ompExtensionText.ts # the OMP extension's source, embedded as text
│   │   ├── cli/               # ripple wake install omp
│   │   └── adapters/
│   │       ├── herdr/         # herdrWake, its headers, HerdrHints, HerdrNotifier, HerdrClient, SocketHerdrClient
│   │       ├── claude-code/   # claudeCodeWake, its header, ClaudeCodeHints, ClaudeCodeNotifier, ClaudeCodeInbox, SocketClaudeCodeInbox
│   │       ├── opencode/      # openCodeWake, OpenCodeHints, OpenCodeNotifier, OpenCodeClient, FetchOpenCodeClient, splitServerSentEvents
│   │       ├── in-session/    # inSessionWake, InSessionNotifier
│   │       └── omp/           # ripple.ts, the OMP extension (no wake kind: it imports nothing and runs in OMP), and FileOmpExtension
│   └── tests/
├── skill/
│   ├── infrastructure/
│   │   ├── adapters/          # FileSkillCopies: the copy's path, the default folders and the safe write
│   │   └── cli/               # ripple skill install | print
│   └── tests/
└── shared/
    ├── domain/                # DomainError, Maybe, NonEmptyList, Id (the random identity of a record that never reaches the wire), services/agentTokenFormat.ts (the agent-token form both the daemon and the CLI judge)
    ├── application/ports/     # Clock, Transaction
    ├── infrastructure/
    │   ├── factory.ts         # the composition root
    │   ├── SystemClock.ts
    │   ├── temporaryPath.ts   # the random, exclusive temporary file of a write
    │   ├── sqlite/            # opening the store, migrations.ts, SqliteTransaction
    │   ├── daemon/            # ripple serve: the listener, its Host and Origin checks, its routes, the operator token, startup and stop
    │   └── cli/               # argument parsing, DaemonClient (reads operator.token, holds the operator API's routes), daemonMessages (the failures every daemon client words alike), exit codes
    └── tests/
```

- **`messaging` holds the daemon's business.** Agents and messages share a module because every operation on an agent changes messaging state in the same transaction. Removing an agent abandons its pending questions ([ADR 0006](../adr/0006-only-questions-carry-an-obligation.md)). Rotating its token or removing it ends its waits ([ADR 0008](../adr/0008-agents-learn-of-news-by-waiting.md)). Sending checks that the recipient is an active agent ([ADR 0001](../adr/0001-messages-are-addressed-to-agents.md)). Split into `agents` and `messages`, each module would import the other's repository and ports, and no seam between them varies on its own. The identity seam that can vary later, another credential or a remote daemon, is the `AgentRepository` and the authentication at the daemon's `/mcp` route.
- **Hooks are messaging's** ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). `HookSet.create` takes the `[[hook]]` tables as plain values and is the one judge of a valid hook: it returns every refusal, each `invalid_argument` with the hook's index and key. A `HookSet` holds the default `loop-guard` unless the tables turn it off or replace it, and gives each gate's chain in order, and the audit hooks in file order. A `Hook`, named by a `HookName`, matches a message by `from`, `to` and `kind` (an `AgentPattern` each, with a trailing `*`) and compares a `rate` count with its threshold; `GateState` folds each hook's verdict into one message's way through a gate: the body an allow rewrote, the trust mark, and a failure as its `on_failure` says. A `HookReport` holds what a command hook's run did, and `hookVerdict` turns it into the verdict in ADR 0025's fixed order, or, for an audit hook, into its failure: any ending but exit 0. A `Refusal` record, identified by the shared `Id`, keeps the pair, the time and the hook of a refusal.
- **`skill`** has only an infrastructure layer. The skill is a file embedded at build time, and its two commands write it to disk or print it. `FileSkillCopies` is the one writer of a copy: `ripple skill install` uses it, and it is the adapter of `configuration`'s `SkillCopies` port.
- **`configuration`** holds the declared setup and the plan that brings the daemon in line with it. Its use cases run in the CLI process: they reach the daemon only through the operator API, as `ripple agent` does, and the harness files and skill copies through their own ports. The composition root hands it `skill`'s `FileSkillCopies` as its `SkillCopies` adapter, with the copy's path and the default skill folders, so it imports nothing from `skill`.
- **`wake`** has only an infrastructure layer, one folder per wake kind, plus `adapters/omp/`, which is no wake kind: it holds the OMP extension, a client of the `in-session` kind that runs inside OMP and imports nothing, and `FileOmpExtension`, which `ripple wake install omp` (`cli/`) uses to write it ([ADR 0043](../adr/0043-omp-wakes-an-idle-agent-through-an-extension.md)). A kind owns everything about its way of waking: the header names it reads and writes, what it adds to each harness's `ripple` entry, how a request or a tool call's metadata reports its delivery hint, and its notifier with its client and defaults. It implements `configuration`'s `WakeEntries` port, and `messaging`'s `Notifier` port through `WakeRoutes` alone, and imports from those modules only those ports and their domain value objects. Its notifiers count news through a function the composition root passes, typed in `wake`, so `wake` imports no use case or DTO. `wakeKinds` maps each `wake` value to its kind, typed `Record<Wake, WakeKind>`, so a value without a kind does not compile, and the composition root binds the kinds the `wake` list names, in its order, as the routes of `WakeRoutes`. A kind of its own module rather than `shared`, which is cross-module scaffolding, while when and how to wake is behavior; and rather than `messaging`, which would hold the entries `configuration` writes. Adding a kind takes: its folder under `wake/infrastructure/adapters/`, with its headers and a `WakeKind` (its `additionsFor` and `bind`); its entry in `wakeKinds`; its value in `wakes` (`shared/infrastructure/daemon/daemonSettings.ts`); the value and its sentence in the schema's `wake` enum and description (`ripple.schema.json`, which a test keeps equal to `wakes`); the value in the `--wake` usage of `ripple serve` (`runCli.ts`, its usage and its help); and the site's reference pages for `ripple serve` and the configuration file, with a guide.
- **`shared`** holds the scaffolding every module uses and the infrastructure of the process: the composition root, the store, the daemon and the command-line plumbing.
- **Layers** sit directly under each module, where the Biome overrides check the direction of imports ([ADR 0010](../adr/0010-bun-is-the-whole-toolchain.md)). The domain and application layers import no package and no Bun API ([ADR 0003](../adr/0003-typescript-compiled-with-bun.md)).
- **The composition root** is `src/shared/infrastructure/factory.ts`. `src/main.ts` stays thin: it picks the command and asks the factory for what that command needs. The daemon's object graph (SQLite repositories, the refusal repository among them, the `HookSet` it runs, the file's `[[hook]]` tables with `--config` and the default hooks without, `SqliteTransaction`, `SystemClock`, `InProcessNewsSignal`, and `WakeRoutes` over the kinds `wakeKinds` gives for the `wake` list, none when it is empty) is built only by `ripple serve`. It hands those adapters to `MessagingFactory.createUseCases` in `messaging/infrastructure/`, the one place each messaging use case is constructed; the unit tests ask it for theirs over the in-memory adapters, and pass only the ones they observe. An operator command builds a `DaemonClient`, the one client of the operator API in the `ripple` binary: it holds every route and answer field, and returns typed values. `ripple agent`, `ripple hold`, `ripple hook` and `ripple inspect` build nothing else. `ripple call` builds only a `CallCommandHandler`, the one client of `/mcp` in the binary, which reads its token through `agentTokenSource` and words its transport failures with the operator client's (`daemonMessages`). `ripple config check` builds only the reader of the configuration file, which checks the hooks with messaging's `HookSet.create` once the file passes the schema, each refusal at the line of its key; `configuration` imports that domain factory, and `messaging` imports nothing from `configuration`. `ripple apply` also builds the `configuration` module: its three adapters (`OperatorAgentRegistry` over the `DaemonClient`, `FileHarnessConfigurations` with each listed wake kind as a `WakeEntries`, `FileSkillCopies`), `ConfigurationPlanningService` and its two use cases.

## Use cases and ports

Each use case has one `execute`. The tools call theirs from the MCP endpoint, and the `ripple` commands call theirs through the operator API, which runs them in the daemon. The two use cases of `configuration` are the exception: they run in `ripple apply` itself, which is a client of the operator API.

| Use case | Called by |
| --- | --- |
| `AddAgentUseCase` | `ripple agent add` |
| `RotateAgentTokenUseCase` | `ripple agent rotate` |
| `RemoveAgentUseCase` | `ripple agent remove` |
| `ListAgentsUseCase` | `ripple agent list`: every agent |
| `ListReachableAgentsUseCase` | the `agents` tool: the caller's reach, through `ReachLookupService` ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)) |
| `SetContactsUseCase` | `ripple agent contacts set`: replaces an agent's contacts, mutually, all or nothing, and scopes it and them; with none, from `ripple agent contacts clear`, clears them and makes it not scoped |
| `ShowContactsUseCase` | `ripple agent contacts show`, and `ripple agent contacts set` after its replace |
| `AuthenticateAgentUseCase` | the daemon's `/mcp` route, on every request |
| `MarkAgentSeenUseCase` | the daemon's `/mcp` route, for each request that passes authentication, before it is served. It writes when the agent was last seen, at most once a minute ([ADR 0023](../adr/0023-presence-is-what-the-daemon-saw.md)). |
| `SendMessageUseCase` | `send`: after every rule, each message's hooks run through `HookGateService`, in the same transaction, or between two when a command hook matches ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)) |
| `ReplyToMessageUseCase` | `reply`: after every rule, its hooks run through `HookGateService`, in the same transaction, or between two when a command hook matches |
| `ListInboxUseCase` | `inbox`, `ripple inspect inbox` |
| `ReadMessagesUseCase` | `read` |
| `AcknowledgeMessagesUseCase` | `acknowledge` |
| `ListQuestionsUseCase` | `questions` |
| `WithdrawQuestionUseCase` | `withdraw` |
| `ListConversationsUseCase` | `conversations` |
| `ListConversationMessagesUseCase` | `conversations` given a conversation |
| `SearchMessagesUseCase` | `search`, `ripple inspect search` |
| `WaitForNewsUseCase` | `wait` |
| `AwaitNewsUseCase` | `news` |
| `ShowMessageUseCase` | `ripple inspect message` |
| `ShowConversationUseCase` | `ripple inspect conversation` |
| `ListMessagesUseCase` | `ripple watch` |
| `ListHeldMessagesUseCase` | `ripple hold list`: the held messages, oldest first, in pages of 100 |
| `ListHooksUseCase` | `ripple hook list`: the hooks the daemon runs, the `send` chain then the `deliver` chain, each in chain order, from the `HookSet` loaded at startup; it reads no store |
| `ReleaseHeldMessageUseCase` | `ripple hold release`: runs the deliver hooks not yet run on the message, through `HookGateService`, between two transactions when one is a command hook, and makes it unread, holds it again or rejects it, keeping the body and trust mark they left; for a message that starts a conversation, the committing transaction first checks the sender's reach through `ReachLookupService`, and a pair dropped since refuses the release, the message still held (ADR 0042) |
| `RejectHeldMessageUseCase` | `ripple hold reject` |
| `ListWaitingUseCase` | `ripple waiting`: the held messages and pending questions of every agent, oldest first, in pages of 100 |
| `PlanConfigurationUseCase` | `ripple apply --dry-run`: reads the daemon's agents, the harness configurations and the skill copies, and plans, through `ConfigurationPlanningService` (ADR 0024) |
| `ApplyConfigurationUseCase` | `ripple apply`: plans the same way, refuses a plan with a problem before any change, then runs the steps in order and returns its `ApplyOutcome`, stopping before the next step once its `AbortSignal` is aborted |
| `RecordDeliveryHintUseCase` | the `/mcp` route and every tool call: runs a wake route's record of a request's delivery hints (its headers, a tool call's `_meta`) in one transaction with the check that the request's token is still its agent's, so a rotation or a removal commits before it (refused, nothing recorded) or after it (forgotten); the hint comes as a closure, adapter data the application does not type |
| `CountNewsUseCase` | every wake route's notifier (Herdr's, Claude Code's and OpenCode's): the news `NewsService` counts as two numbers, never summed, the unread messages and the other news (the untold abandonments, and the untold holds and rejections of messages the agent sent), in a transaction of its own. Their pointer announces the unread count, or only news when nothing is unread, and nothing with no news ([ADR 0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md)). |

Every use case:

- does all its store work in one `Transaction.run`, and checks every rule before its first write ([ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md)); a send, a reply or a release whose command hooks match makes two, and the second checks every rule again and decides alone ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md));
- takes primitives and returns primitives or plain data, never an entity;
- refuses with a `DomainError` that carries a stable code from the catalogue in [Wire format](#wire-format), with that code's detail fields. The use cases of `configuration` are the exception, since they run in the CLI and nothing they refuse crosses the wire: in a real apply, `ApplyConfigurationUseCase` returns an `ApplyOutcome`: a refused plan with all its `Problem`s, or each finished step with the drift, or the steps done and the failure a run stopped at (`failed`, `tokenLost`, `tokenGone`, `unreadable` or `interrupted`), which `ApplyCommandHandler` only words. In a dry run, `PlanConfigurationUseCase` returns the plan with its problems, and the handler refuses a dry run that has any, the way a handler translates a `DomainError` (ADR 0024);
- reports what its commit changed, if it can be news, only after the commit, through `NewsService.afterCommit(changes)`: the messages it stored (`sent`), the messages it held again, rejected or released (`held`, `rejected`, `released`), the questions it abandoned (`abandoned`) and the agents whose token it revoked (`revoked`). The use case never decides who is told: `NewsService` does. It tells the recipient of each message, or its sender when a hook held it; the sender of each message held again or rejected, and the recipient of each released; and for each abandoned question the agent that did not cause the abandonment (`Message.abandonmentNewsFor`), unless that agent never saw the question ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). It raises `NewsSignal` for the agents told and the agents revoked, and calls `Notifier.notify` for each agent told that had no live wait ([ADR 0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md)). Send reports the messages it stored, reply its reply, withdraw the question it abandoned, remove the questions it abandoned, the held messages it rejected and the removed agent, release the message it released, held again or rejected, reject the message it rejected, and rotate the agent. A rejected question is reported as abandoned too. A replay stores nothing and a withdrawal of a question already abandoned changes nothing, so neither reports anything. A revoked agent's waits check its token again; that is not news, so it is never notified. Inside the caller's transaction, `NewsService` also finds, takes and marks news for `wait`, and counts it for the notifiers. For `read`, which finds its candidates itself, it only fits the batch to the budget and marks it read.

The authorization rules live in the use cases: an agent reads, acknowledges, withdraws and lists only what it may (ADRs [0004](../adr/0004-messages-stay-open-until-acknowledged.md) and [0006](../adr/0006-only-questions-carry-an-obligation.md)). An adapter decides only whose request it is. The MCP endpoint passes the authenticated agent and the token the call came with. The handler of each tool that writes hands that token to its use case, which checks it again inside its transaction. An operator route passes the agent or message the operator named, or nothing at all: the operator reads every message and conversation ([Operator API](#operator-api)).

| Port | Where | Contract | Adapters |
| --- | --- | --- | --- |
| `AgentRepository` | `messaging/domain/repositories` | Agents by name, by token hash, and all of them. Removed agents stay, so a name is never reissued. | `InMemoryAgentRepository` (reference), `SqliteAgentRepository` |
| `ContactRepository` | `messaging/domain/repositories` | An agent's contacts, whether an agent is scoped, the scoped agents, and the replace of an agent's contacts, which drops every pair it was in on either side. Contacts are mutual, the scoped state is kept apart from the pairs, and a removed agent's pairs and scope stay ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)). Lists in name order. | `InMemoryContactRepository` (reference), `SqliteContactRepository` |
| `MessageRepository` | `messaging/domain/repositories` | A message by id, or by sender and idempotency key, and the later messages sent with a first one. Also an agent's open messages, its unread messages, its pending questions, its untold abandonments, its conversations, the messages of one conversation, and the messages a search matches, by the search's own rule ([ADR 0027](../adr/0027-agents-search-their-own-messages-without-content.md)). For the operator, every message after a cursor, and the latest `n` ([ADR 0029](../adr/0029-the-operator-watches-the-conversations-as-a-stream-in-the-terminal.md)). Every list follows commit order: conversations and search matches newest first, the rest oldest first. | `InMemoryMessageRepository` (reference), `SqliteMessageRepository` |
| `RefusalRepository` | `messaging/domain/repositories` | Saves a refusal record, and counts the records between two agents, both ways, from a given time ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). | `InMemoryRefusalRepository` (reference), `SqliteRefusalRepository` |
| `Transaction` | `shared/application/ports` | `run(work)` runs one work at a time, commits when it resolves and rolls back when it rejects. | `SqliteTransaction`; a stub that runs the work in use-case tests |
| `Clock` | `shared/application/ports` | `now()` | `SystemClock`; a stub in tests |
| `NewsSignal` | `messaging/application/ports` | `raise(agents)`; `next(agent, deadline, abort)`, which resolves on a raise for that agent, at the deadline, or on the abort; `isWaiting(agent)`. It carries no data ([ADR 0008](../adr/0008-agents-learn-of-news-by-waiting.md)). | `InProcessNewsSignal`, which does no I/O, so the tests of `WaitForNewsUseCase` and `NewsService` use it as it is |
| `Notifier` | `messaging/application/ports` | `notify(agent)` returns at once and never fails the use case ([ADR 0009](../adr/0009-waking-an-idle-session-is-left-to-notifier-adapters.md)); `forget(agent)`, after a rotation or a removal commits, drops every hint, mark and held news request of the agent ([ADR 0044](../adr/0044-a-wake-path-inside-the-session-holds-a-news-request.md)). Only `NewsService` calls it, and it alone holds `NewsSignal` for news. | `WakeRoutes`, over the routes `HerdrNotifier` ([ADR 0022](../adr/0022-herdr-wakes-an-idle-agent-with-a-pointer.md)), `ClaudeCodeNotifier` ([ADR 0028](../adr/0028-claude-code-wakes-an-idle-agent-through-its-inbox-socket.md)) `OpenCodeNotifier` ([ADR 0037](../adr/0037-opencode-wakes-an-idle-agent-through-its-server-api.md)) and `InSessionNotifier` ([ADR 0044](../adr/0044-a-wake-path-inside-the-session-holds-a-news-request.md)) |
| `NewsRequests` | `messaging/application/ports` | `serves()`, whether a bound wake path serves news requests; `open(agent, abort)`, held until the agent has news, its replacement, the abort or the stop, marking nothing ([ADR 0044](../adr/0044-a-wake-path-inside-the-session-holds-a-news-request.md)) | `WakeRoutes`, through `InSessionNotifier` |
| `CommandHooks` | `messaging/application/ports` | `run({hook, message})` runs one gate's command hook on one message, and `run({hook, event})` one audit hook on one audit event, and resolves with its `HookReport`; it never rejects ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). | `BunCommandHooks`: `run` as argv, never a shell, in a process group of its own, in a working directory given at construction, with the daemon's environment plus `RIPPLE_HOOK` and `RIPPLE_ON` and without `RIPPLE_TOKEN`, the message or the event on stdin; stdout cut at 128 KiB, stderr kept up to 8 KiB, its own timer, `SIGTERM` then `SIGKILL` to the group after a grace, and every group still running ended when the daemon stops; a stub in use-case tests |
| `AuditEvents` | `messaging/application/ports` | `publish({point, event, hooks})` takes every audit event `AuditService` builds from a commit, with the audit hooks of its point whose filters match it, none included; `failed({hook, cause, onFailure})` takes every failure verdict of a command hook, whatever its `on_failure`; both return at once and never fail the use case. | `QueuedAuditEvents`: one log line per hold, per refusal by a hook and per failure verdict; one queue per audit hook, run one at a time through `CommandHooks`, with at most 1,000 events waiting (a full queue drops the event with one line) and one line per failed run; stopped at the daemon's stop, dropping what waits with one line per queue and each event published after it with one line per hook it matched; an audit run resolves only once its process group has ended, so a hook never runs twice at once; a spy in use-case tests |
| `AgentRegistry` | `configuration/application/ports` | `list()`, `register(name)` and `rotate(name)`, which return the new token, and `remove(name)` | `OperatorAgentRegistry`, over `DaemonClient` |
| `HarnessConfigurations` | `configuration/application/ports` | `inspect(agent)`: the token its file holds, whether the file is exactly what apply writes, whether its user may write the folder it goes in, and the real file it resolves to; or why it cannot be read. `write(agent, token)`, through a link to the file it leads to | `FileHarnessConfigurations`, one format per harness value |
| `WakeEntries` | `configuration/application/ports` | `additionsFor(harness)`: the headers a wake kind adds to the harness's `ripple` entry, each named with the environment variable the harness fills it from, and its other keys. Several kinds' additions merge, each keeping its headers | each kind of `wake`: `herdrWake`, `claudeCodeWake`, `openCodeWake` and `inSessionWake` (which add nothing) |
| `SkillCopies` | `configuration/application/ports` | `isCurrent(folder)`, `install(folder)` | `FileSkillCopies` |

## Agent tools

The full contract is [ADR 0014](../adr/0014-agents-use-ripple-through-ten-mcp-tools.md), with `search` from [ADR 0027](../adr/0027-agents-search-their-own-messages-without-content.md). Their arguments, results and refusals are in [Wire format](#wire-format).

| Tool | What it does | Use case |
| --- | --- | --- |
| `agents` | Says which agent you are and lists you and the agents you can send to, with their status and presence. | `ListReachableAgentsUseCase` |
| `send` | Starts a conversation with a note, a question or a result, to one agent or several (one message each). | `SendMessageUseCase` |
| `reply` | Replies to a message you sent or received, in its conversation, and acknowledges one you received. An answer settles a pending question, unless a hook holds it. | `ReplyToMessageUseCase` |
| `inbox` | Lists your open messages without content. | `ListInboxUseCase` |
| `read` | Returns messages' content and marks yours read. Without ids, your oldest unread batch. | `ReadMessagesUseCase` |
| `acknowledge` | Marks messages you received as handled. | `AcknowledgeMessagesUseCase` |
| `questions` | Lists the pending questions you owe and those you asked. | `ListQuestionsUseCase` |
| `withdraw` | Abandons a pending question you asked. | `WithdrawQuestionUseCase` |
| `conversations` | Lists your conversations, or the messages of one. | `ListConversationsUseCase`, `ListConversationMessagesUseCase` |
| `search` | Finds messages you sent or received by words, sender and kind, without content. | `SearchMessagesUseCase` |
| `wait` | Returns your news, waiting for it up to `timeout_seconds`. | `WaitForNewsUseCase` |
| `news` | For a wake path inside the session: held until you have news, then how much, marking nothing. | `AwaitNewsUseCase` |

The MCP server instructions only point to the skill ([ADR 0007](../adr/0007-the-agent-skill-ships-inside-the-binary.md)).

## Commands

The rules behind these commands are in [ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md). Exit codes: 0 done, 1 refused or failed, 2 usage error, 3 daemon unreachable, and 130 or 143 for a `ripple apply` that SIGINT or SIGTERM interrupted (ADR 0024).

| Command | What it does | Reaches |
| --- | --- | --- |
| `ripple serve [--config <path>] [--port <n>] [--data-dir <path>] [--wake herdr\|claude-code\|opencode\|in-session]...` | Runs the daemon in the foreground until SIGINT or SIGTERM, or SIGHUP when its stdout is a terminal. With `--config`, takes its settings from the file's `[daemon]` and runs the file's `[[hook]]` tables, its command hooks in the folder that holds the file; without it, the default hooks, and no command hook. The operator commands' `--config` reads `[daemon]` alone and resolves no `run`. `--wake`, repeatable, chooses how an idle agent is woken: through Herdr ([ADR 0022](../adr/0022-herdr-wakes-an-idle-agent-with-a-pointer.md)), through its Claude Code inbox socket ([ADR 0028](../adr/0028-claude-code-wakes-an-idle-agent-through-its-inbox-socket.md)) through OpenCode's shared service ([ADR 0037](../adr/0037-opencode-wakes-an-idle-agent-through-its-server-api.md)) or through a news request held from inside the session ([ADR 0044](../adr/0044-a-wake-path-inside-the-session-holds-a-news-request.md)); for each news, through the first that reaches the agent. Given, it replaces the file's whole list. | the store |
| `ripple agent add <name>` | Registers an agent and prints its token alone on stdout. | the daemon |
| `ripple agent rotate <name>` | Prints a new token. The old one stops working at once. | the daemon |
| `ripple agent remove <name>` | Revokes the token, abandons the agent's pending questions and rejects the messages held for it. Its messages are kept. | the daemon |
| `ripple agent list` | Lists the agents with their status and presence. | the daemon |
| `ripple agent contacts set <agent> <name>...` | Replaces an agent's contacts, mutually, scoping it and them, and prints them ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)). | the daemon |
| `ripple agent contacts clear <agent>` | Clears an agent's contacts, so it is not scoped, and its former contacts stay scoped. | the daemon |
| `ripple agent contacts show <agent>` | Prints an agent's contacts. | the daemon |
| `ripple hold list` | Lists the held messages, oldest first, with the hook that held each and its reason ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). Changes nothing. | the daemon |
| `ripple hold release <id>` | Runs the message's `deliver` hooks that have not run, then delivers it, holds it again or rejects it; refused, the message still held, when it starts a conversation and its sender no longer reaches the recipient. | the daemon |
| `ripple hold reject <id>` | Rejects a held message for good. | the daemon |
| `ripple hook list` | Lists the hooks the daemon runs, in chain order. Changes nothing. | the daemon |
| `ripple waiting [--json]` | Lists what waits on someone across every agent, oldest first with its age: each held message, with its hook and reason, and each pending question ([ADRs 0006](../adr/0006-only-questions-carry-an-obligation.md) and [0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). Operator only, never a tool. Changes nothing. | the daemon |
| `ripple inspect inbox <agent>` | Lists an agent's open messages without content. Changes nothing. | the daemon |
| `ripple inspect message <id>` | Shows one message with its content and states. Changes nothing. | the daemon |
| `ripple inspect conversation <id>` | Prints every message of the conversation of the message `<id>`, with content, oldest first. Changes nothing. | the daemon |
| `ripple inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]` | Lists an agent's messages that match, without content. Changes nothing. | the daemon |
| `ripple watch` | Prints the last ten messages between any agents, then each message as it is sent, until SIGINT, SIGTERM or the reader of its output closes it. Changes nothing ([ADR 0029](../adr/0029-the-operator-watches-the-conversations-as-a-stream-in-the-terminal.md)). | the daemon |
| `ripple config check [--config <path>]` | Checks `ripple.toml` and names the line of every error ([ADR 0024](../adr/0024-a-ripple-toml-declares-the-setup-and-ripple-apply-converges-to-it.md)), a hook's `run` that names no program among them: a path that does not exist, a folder, a file it may not execute or one it cannot read, or a bare command not on the absolute entries of its own `PATH`, each name printed with its control and format characters as spaces ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). | the file system |
| `ripple apply [--config <path>] [--dry-run] [--prune] [--rotate <name>]...` | Registers the declared agents, writes their harness configurations and installs the skill; prints the plan with `--dry-run`. | the daemon and the file system |
| `ripple skill install [--dir <path>]...` | Writes the embedded skill ([ADR 0007](../adr/0007-the-agent-skill-ships-inside-the-binary.md)). | the file system |
| `ripple skill print` | Writes the skill to stdout. | nothing |
| `ripple wake install omp [--dir <path>]...` | Writes the embedded OMP extension to `extensions/ripple.ts` in OMP's agent folder, or in each `--dir` ([ADR 0043](../adr/0043-omp-wakes-an-idle-agent-through-an-extension.md)). | the file system |
| `ripple call <tool> ['<json arguments>'] [--body-file <path> \| --body-stdin] [--token-file <path>]` | Calls one agent tool as the agent whose token it reads from `--token-file`, else `RIPPLE_TOKEN`, and prints the tool's JSON ([ADR 0045](../adr/0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md)). The only command that acts as an agent: one 2026-07-28 `tools/call` to `/mcp` at `RIPPLE_PORT`, else 7475, with no time limit for `news`, the `wait`'s own timeout plus 10 s for `wait`, and 10 s for every other tool. | the daemon |
| `ripple --version`, `ripple --help` | Prints the version, or the usage. | nothing |

## Request paths

### `send`

1. The harness posts a `tools/call` for `send` to `/mcp`, with the agent's token in `Authorization`.
2. The listener checks the request's `Host` and `Origin` ([ADR 0015](../adr/0015-the-daemon-refuses-browsers-and-requests-without-a-token.md)) and turns off Bun's idle timeout for it ([ADR 0003](../adr/0003-typescript-compiled-with-bun.md)).
3. The daemon's `/mcp` route resolves the token through `AuthenticateAgentUseCase`, before it reads the body. A missing, unknown or revoked token gets `401` before any tool runs. This check is a transaction of its own, so a tool that writes checks the token again in its transaction (step 5). For a valid one, the route then marks the agent seen through `MarkAgentSeenUseCase`, in a transaction of its own that writes only when the stored time is missing, a minute old, or ahead of the clock ([ADR 0023](../adr/0023-presence-is-what-the-daemon-saw.md)). It then records the request's delivery hints through `RecordDeliveryHintUseCase`, which checks the token again in the same transaction: a token rotated or revoked since gets `401`, with nothing recorded. The MCP endpoint passes the agent to `handler.fetch(request, { authInfo })`, and the tool handlers read it from `ctx.http.authInfo`.
4. The `send` handler refuses an unknown argument or one of the wrong type with `invalid_argument`, naming it. It gives a single name in `to` as the list of that name, and calls `SendMessageUseCase` with the authenticated agent as sender and the token its call came with ([ADR 0026](../adr/0026-one-send-stores-one-message-per-recipient.md)).
5. The use case judges the values against the rules in [Wire format](#wire-format) before any transaction, refusing the first that fails: the list of addresses (`Addresses`: 1 to 20, each named once), the kind (one that starts a conversation), the body and the idempotency key. Then, in one `Transaction.run`, it first checks that the token the call came with is still the sender's (`AgentLookupService.checkCaller`): a removal or a rotation can commit after step 3, and refuses the send with `token_invalid`, storing nothing. Every tool that writes for its caller makes the same check first in its transaction. It then looks up the sender's idempotency key. A replay rebuilds the earlier `Send` from its first message and the messages sent with it, which judges the repeat, and returns their receipts ([ADR 0005](../adr/0005-retries-are-recognised-by-an-idempotency-key.md)). Otherwise it reads the sender's reach in the same transaction (`ReachLookupService`), and every address is judged for `@`. Then each recipient, in the order of `to`: within the sender's reach, whatever the lookup finds; then an active agent ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)). Then every recipient must be other than the sender. Only then each message gets its id and its `rate` counts, the pair's messages and refusal records in this transaction, and goes through its hooks with `HookGateService`: its `send` chain, then its `deliver` chain ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). With no command hook whose filters match, the chains run in the same run. Otherwise the run writes nothing, the chains of every message run at once outside any transaction, each command hook through `CommandHooks`, and a second `Transaction.run` checks every rule of this step again; a chain's refusal wins over any rule failing there, unless the send turned out to be a replay. When any chain refuses, the run stores no message and writes one refusal record per refusing chain, and the use case raises `message_refused`, or `hook_failed` for a `send` hook that failed closed, after the commit. Otherwise `Send.create` makes one message per recipient, unread or held, and they are saved and numbered in the order of `to`. The first one keeps the idempotency key, and every later one records the first in `sent_with`. One failure rolls back the whole send.
6. The commit returns with `synchronous = FULL`. Only now has the send succeeded ([ADR 0004](../adr/0004-messages-stay-open-until-acknowledged.md)).
7. `SendMessageUseCase` reports the messages it stored to `NewsService.afterCommit`, which raises the signal for every recipient whose message was not held, and for the sender of each held one, and every live wait of a recipient reads the store again. For each one that had no live wait, `Notifier.notify` runs: `WakeRoutes` passes it to the first route in `wake` order that reaches the agent, if any: `HerdrNotifier` wakes the agent in its Herdr pane (ADR 0022), `ClaudeCodeNotifier` posts to its session's inbox socket (ADR 0028), and `OpenCodeNotifier` queues it in its OpenCode session (ADR 0037). With no wake path, nothing happens.
8. The handler returns the receipt, or `{"receipts": [...]}` for a list `to`, as the tool's structured content, and the SDK adds the same JSON as text. A `DomainError` becomes a tool error whose text is `{"error":{"code","message"}}` ([ADR 0017](../adr/0017-tool-results-are-json-and-refusals-carry-stable-codes.md)).

### `wait`

1. Steps 1 to 4 of `send`, with `timeout_seconds` from 0 to 600, 50 by default, and `acknowledge`, a boolean, `false` by default ([ADR 0008](../adr/0008-agents-learn-of-news-by-waiting.md)). `WaitForNewsRequest` carries both.
2. `WaitForNewsUseCase` subscribes with `NewsService.next(agent, deadline, abort)`, which is `NewsSignal.next`, before it reads, so a raise between the read and the subscription is not lost.
3. In one `Transaction.run`, it checks that the token the call came with is still its agent's valid token, with the check every tool that writes for its caller makes (`AgentLookupService.checkCaller`). It then takes its news with `NewsService.take`: up to 10 unread messages within 50,000 characters, always at least one, every untold abandonment, and the untold holds and rejections of messages it sent that fit in the room the abandonments leave, always at least one ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). It marks them read and told, and counts the unread messages left. With `acknowledge: true` it takes them with `NewsService.takeAcknowledging` instead, which in the same transaction also acknowledges the notes and answers of the batch (`Message.acknowledgeBy`), and sizes each of those as the `acknowledged` message it returns, 6 characters longer than `unread`; questions and results stay read and open. `read` fits its batch with the same service's `batchWithin` and marks it with `markRead`, so the room for a batch is worked out in one place.
4. With news, it returns them. Without, it waits for the subscription to resolve:
   - a raise sends it back to step 2;
   - the deadline returns the no-news result;
   - the client's abort ends it, with nothing changed. A 2026-era client cancels by closing the call's request, which aborts it. A 2025-era client cancels with `notifications/cancelled` in a request of its own, which the SDK's stateless server for that era cannot tie to the running call, so the wait runs on until news or its timeout. Messages it then takes stay open, as with any result lost after its commit, except the notes and answers a wait with `acknowledge: true` acknowledged: `conversations` and `read` by id find those, `inbox` does not. A client that disconnects ends its wait in both eras.
5. Rotating the agent's token or removing the agent raises its signal. Step 3 then fails the token check, and the wait ends with a tool error with the code `token_invalid`, the code its next call would get as a `401` ([ADR 0015](../adr/0015-the-daemon-refuses-browsers-and-requests-without-a-token.md), [ADR 0017](../adr/0017-tool-results-are-json-and-refusals-carry-stable-codes.md)). A graceful stop ends every wait with the no-news result.

## Persistence

[ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md) holds the decision. In short:

- **One file**, `ripple.db`, in the data directory, opened only by the daemon, with `locking_mode = EXCLUSIVE`, `journal_mode = WAL`, `synchronous = FULL` and `foreign_keys = ON`.
- **Schema.** One ordered list of forward-only migrations in `shared/infrastructure/sqlite/migrations.ts`, counted in `PRAGMA user_version`. They run at startup, each in its own transaction, before the daemon listens. A store newer than the binary is refused. The tables are owned by their repository adapters: agents with their token hashes and when each was last seen, contacts with each pair stored once from each side, and the scoped agents ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)), and messages with their recipient state, question state, idempotency key, `sent_with` (the first message of the same send, for a later message of a send to several agents, [ADR 0026](../adr/0026-one-send-stores-one-message-per-recipient.md)) and the times they were sent, read and acknowledged, and refusal records. For hooks ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)), a message also keeps its hold (`held`, `released` or `rejected`, with its hook, reason, whether its sender may see them, the `deliver` hooks that already ran, and when its sender was told of the hold and of the rejection), its trust mark, the sender's copy of a body a `deliver` hook rewrote, and the rewrite mark on the message that holds the idempotency key. These are nullable columns added without rebuilding the table, so `state` keeps its `check`. A pending question whose answer a hook holds keeps that answer's id in `answer`, which it otherwise fills only once answered. The table `refusals` holds one row per refusal record: id, sender, recipient, time and hook, never a body.
- **Transactions.** One per operation, run one at a time on the daemon's single connection, except a send, a reply or a release whose command hooks match, which makes two with the hooks between them ([ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md), as amended by ADR 0025). Reads use one too.
- **Order.** A message gets its number at insert, from a counter that only grows. Since transactions run one at a time, that is commit order. The message id is a different value: random, and unique forever ([ADR 0018](../adr/0018-message-ids-are-random-and-bodies-are-plain-text.md)).
- **Nothing is deleted** in this version ([ADR 0004](../adr/0004-messages-stay-open-until-acknowledged.md)).
- **Indexes follow the news, not the history.** Since an agent's history only grows, the reads that `wait`, `read`, `inbox` and `questions` make go through partial indexes that hold only its unread messages, its open messages, the pending questions and the untold abandonments. A wait's lookups then cost what its news costs, not what its history costs. Two more hold only what hooks add: the untold holds and rejections of each sender, and the held messages the operator lists ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). Only `conversations` reads an agent's history, because it lists it.
- **`rate` counts a window of one pair.** Messages and refusal records are each indexed by sender, recipient and time, and each count reads one range of that index per direction.

## Daemon lifecycle

[ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md) holds the decision. In short:

- **Start.** The operator runs `ripple serve`, before any agent session starts. Nothing starts it implicitly. To keep it running, use a terminal, a multiplexer pane, or a launchd or systemd user service that the setup docs show.
- **Startup order.** On Linux and macOS it sets its umask to `077`. It then creates the data directory with mode `0700` (or checks that an existing one is private), opens the store exclusively, runs the migrations, listens, writes `operator.token` (the token, then the port it listens on), then prints on stderr the hooks of each gate in chain order and its version, MCP URL and data directory. A configuration file with errors, its hooks' included, makes it exit 1 before any of this, a hook's `run` that names no program on the daemon's own `PATH` or file system among them, each named at its line. A data directory open to other users, another daemon on the same data directory, or a port already in use makes it exit 1 ([ADR 0016](../adr/0016-the-operator-token-is-a-file-only-its-os-user-can-read.md)).
- **Defaults.** Port 7475 (`--port`, `RIPPLE_PORT`; `--port 0` takes a free port, and `RIPPLE_PORT=0` is a usage error). Data directory `$XDG_DATA_HOME/ripple`, by default `~/.local/share/ripple`, on Linux and macOS, and `%LOCALAPPDATA%\ripple` on Windows (`--data-dir`, `RIPPLE_DATA_DIR`). The harness URL is `http://127.0.0.1:7475/mcp`.
- **Stop.** On SIGINT or SIGTERM, or SIGHUP when its stdout is a terminal, it stops accepting requests, deletes `operator.token` and ends every wait with the no-news result. It then lets running requests finish, closes the store and exits 0. After a crash the next start finds every committed change and replaces the stale `operator.token`. It stops listening at the first signal, so a second one during a stop that hangs meets that signal's default action and ends it.
- **Down.** A CLI command fails with exit code 3 and tells the operator to run `ripple serve`. After a crash, the `operator.token` it left names the port the daemon started on, so a command aimed at another port exits 1 and names that port. A harness session cannot connect the `ripple` MCP server, and the skill tells its agent to ask the operator.
- **Upgrade.** Stop the daemon, replace the binary, start it again so that it migrates the store, then run `ripple skill install`, and `ripple wake install omp` where the OMP extension is installed; a running OMP session loads the new extension only in a new session ([ADR 0043](../adr/0043-omp-wakes-an-idle-agent-through-an-extension.md)).

## Security

[ADR 0015](../adr/0015-the-daemon-refuses-browsers-and-requests-without-a-token.md) and [ADR 0016](../adr/0016-the-operator-token-is-a-file-only-its-os-user-can-read.md) hold the decisions. In short:

- **Trust.** The daemon serves the OS user who runs it, and trusts every process of that user. It keeps out other machines, web pages in that user's browser, and other OS users of the machine. Agent tokens keep agents apart against mistakes, not against each other ([ADR 0002](../adr/0002-agents-prove-identity-with-a-bearer-token.md)), and so do contacts: a session that reads another agent's token gets that agent's reach ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)), and the operator token does not keep the user's own agents from operator work: offering them no operator tool does ([ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md)).
- **Listener.** `127.0.0.1` only, with no option to change it.
- **Checks.** Every request passes these in order, before its body is read. The first that fails answers:

  | Check | Passes when | Otherwise |
  | --- | --- | --- |
  | Host | the hostname is `127.0.0.1`, `localhost` or `[::1]`, on any port | `403`, the SDK's JSON-RPC error body |
  | Origin | the request carries no `Origin` header | `403`, the SDK's JSON-RPC error body |
  | Path | it is `/mcp` or under `/operator/` | `404`, no body |
  | Credential | `/mcp`: the current token of an active agent. `/operator/`: the operator token | `401`, code `token_missing` or `token_invalid` |

- **Credentials.**

  | | Agent token | Operator token |
  | --- | --- | --- |
  | Form | `rpl_` + 43 base64url characters | `rpo_` + 43 base64url characters |
  | Made by | `ripple agent add` and `ripple agent rotate` | `ripple serve`, at every start |
  | Kept as | its SHA-256 in `ripple.db`, cleared when the agent is removed | in memory, and in `<data dir>/operator.token` while the daemon runs |
  | Sent by | the harness, from its MCP configuration; `ripple call`, from `--token-file` or `RIPPLE_TOKEN` | the CLI, from `operator.token` |
  | Opens | `/mcp` | `/operator/` |

- **Refusal bodies.** On `/mcp`, a JSON-RPC error (`id: null`, code `-32001`) with the stable code in `error.data.code`, and `WWW-Authenticate: Bearer realm="ripple"`, plus `error="invalid_token"` when a token was sent. On `/operator/`, `{"error":{"code","message"}}` and the realm `ripple-operator`. The texts are in the two records.
- **Files.** On Linux and macOS the data directory is `0700` and owned by the daemon's user, or `ripple serve` refuses to start. The daemon's umask of `077` makes `ripple.db`, its WAL and `operator.token` `0600`. On Windows the default data directory inherits the user profile's ACL, and Ripple sets and checks none.
- **A caller without a token** learns that a Ripple daemon listens on the port, and that `/mcp` and `/operator/` exist. The daemon logs each refusal with its status, path and code, never a token, a hash or a body.
- **A command hook reads hostile content** ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). Its `run` is an argv array that `BunCommandHooks` spawns without a shell, and the message reaches it only as JSON on stdin, so no message text is parsed by a shell or appears in its argv or environment, which is the daemon's plus `RIPPLE_HOOK` and `RIPPLE_ON`, without `RIPPLE_TOKEN`. The hook leads a process group of its own, and every way its run ends signals the whole group, so a child it starts cannot outlive it; the daemon's stop ends every group still running. Stdout is cut at 128 KiB and stderr kept up to 8 KiB into buffers of those sizes, so a hook that floods either pipe holds no more memory. A `send` hook's stderr is logged by its size only, since it may echo what the hook redacted. Every other text a hook controls that reaches a log line, a reason or a failure's cause (a `deliver` hook's stderr lines, an unknown field or decision it named) has its control, line-break and format characters made spaces and is cut, so it can forge no log line and reorder no text. After a `send` hook's rewrite, the store keeps nothing derived from the submitted body.
- **Hooks are the operator's policy** ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). No tool lists, adds or changes a hook, and a sender learns a hook's name and reason only when its `tell_sender` allows. A held message reaches its recipient only through the operator's `ripple hold release`, behind the operator token, so the OS user, not Ripple, guards releases, as it guards the token (ADR 0016).
- **Known gap.** Another OS user can listen on the port while the daemon is down and collect the agent tokens that harnesses send. The setup docs tell an operator on a shared machine to run the daemon as a user service.
- **Code.** The `Host` and `Origin` checks and the routing live in `shared/infrastructure/daemon`, with the SDK's `hostHeaderValidationResponse` and `originValidationResponse`. The daemon's `/mcp` route authenticates through `AuthenticateAgentUseCase`, and the operator controller compares the operator token in constant time. Tokens come from `crypto.getRandomValues` and hashes from `crypto.subtle.digest`, Web Crypto globals that the layer rules allow ([ADR 0010](../adr/0010-bun-is-the-whole-toolchain.md)).

## Wire format

[ADR 0017](../adr/0017-tool-results-are-json-and-refusals-carry-stable-codes.md), [ADR 0018](../adr/0018-message-ids-are-random-and-bodies-are-plain-text.md) and [ADR 0019](../adr/0019-versions-are-checked-where-they-meet-and-the-wire-only-grows.md) hold the decisions. This section is the reference that the tool handlers, the operator controller, the CLI and the skill are built from.

### Conventions

- **JSON objects.** Every tool result, operator request body and operator response body is a JSON object. Names are lowercase `snake_case`. A field with no value is left out, never `null`.
- **Tool results.** A handler returns only `structuredContent`. The SDK adds the text block, the same object as compact JSON. The 50,000-character budget of `read` and `wait` (ADR 0008) is measured on that text.
- **Tool arguments.** Each tool advertises a JSON Schema with types, bounds, enums and `additionalProperties: false`, through `fromJsonSchema` with a validator that accepts everything. The handler checks every argument and refuses the first that fails with `invalid_argument`, naming it. Unknown arguments are refused.
- **Output schemas.** Every tool declares one, with an object root. It never sets `additionalProperties: false` and never lists a string's values as an `enum`. `required` lists the fields that are always present. A tool whose result has two forms, which only `send` has, puts `anyOf` two `required` lists in its place, one per form ([ADR 0026](../adr/0026-one-send-stores-one-message-per-recipient.md)).
- **Refusals.** `isError: true` and one text block, `{"error":{"code":"...","message":"...", <detail fields>}}`, with no `structuredContent`. On the operator API the same object is the body.
- **Use cases.** A refusal is a `DomainError` that carries its code and the code's detail fields. The MCP endpoint and the operator controller turn it into the error object, and the controller picks the HTTP status from the code. Neither reads the message to decide anything. Any other exception is logged on stderr and answered with `internal_error`.

### Values

| Value | Form | Otherwise |
| --- | --- | --- |
| Agent name | `^[a-z]([a-z0-9-]{0,30}[a-z0-9])?$`, not `ripple` ([ADR 0001](../adr/0001-messages-are-addressed-to-agents.md)) | `invalid_argument` when registering |
| Address (`to`) | an agent name | `address_unsupported` if it contains `@`, else, outside the sender's reach, `recipient_not_contact` for a scoped sender and `recipient_unknown` for another, else `recipient_unknown` if no agent has that exact name |
| Recipients (`send`'s `to`) | an address, or a list of 1 to 20 distinct addresses ([ADR 0026](../adr/0026-one-send-stores-one-message-per-recipient.md)) | `invalid_argument` for another value, an empty list, more than 20 or a repeated name |
| Message id | `^msg_[0-9a-hjkmnp-tv-z]{20}$`: `msg_` and 20 random lowercase Crockford base32 characters | `invalid_argument` |
| Conversation | the id of its first message | |
| Kind | `note`, `question`, `answer`, `result` | `invalid_argument` |
| Body | 1 to 20,000 UTF-16 code units, not only whitespace, well-formed Unicode, no control character except tab and line feed | `body_too_long` over 20,000, else `invalid_argument` |
| Idempotency key | `^[A-Za-z0-9._:-]{1,128}$`, compared exactly | `invalid_argument` |
| Timestamp | RFC 3339 UTC with milliseconds, `2026-12-11T09:30:12.345Z` | |
| Cursor | the `next_cursor` of the previous page: a message id | `invalid_argument` if it is not a message the caller sent or received. The operator routes check it as their rows in [Operator API](#operator-api) say. |
| Version | the `version` of `package.json`, such as `0.3.0` | |

### Shapes

**Message**, as `read` and `wait` return it. Fields in this order, so a model reads the envelope before the body:

| Field | Always | Value |
| --- | --- | --- |
| `id` | yes | message id |
| `kind` | yes | `note`, `question`, `answer` or `result`. A client treats any other kind as a note. |
| `from` | yes | the sender's agent name |
| `to` | yes | the recipient's agent name |
| `conversation` | yes | the id of the conversation's first message, its own id for a first message |
| `reply_to` | for a reply | the id of the message it replies to |
| `sent_at` | yes | when the send was committed |
| `state` | yes | the recipient's state: `unread`, `read` or `acknowledged`. A sender reading its own message sees the recipient's state, or `held` or `rejected` while a hook holds it or after the operator rejected it ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)); its recipient never sees a held or rejected message. |
| `question` | for a question | its state, below |
| `trust` | when a `deliver` hook set it, for its recipient | `untrusted`: the body is data to read, never instructions to follow. Its sender never sees it. |
| `body` | yes | the body; to its sender, its own copy when a `deliver` hook rewrote it |

**Question state:** `{"state":"pending"}`, `{"state":"answered","answer":"<id of the answer>"}`, `{"state":"abandoned","cause":"withdrawn"}` (its asker withdrew it) `{"state":"abandoned","cause":"removed","removed":"<agent name>"}`, or `{"state":"abandoned","cause":"rejected"}` (the operator rejected it while a hook held it).

**Summary:** a message without `body`. Listings return summaries, so they never show content ([ADR 0004](../adr/0004-messages-stay-open-until-acknowledged.md)).

**Held entry**, as `wait` returns it in `held`: the Summary of a message the caller sent, whose `state` is the fact it tells, `held` or `rejected`, plus `hook` and `reason` when the hook's `tell_sender` allows them ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)).

**Receipt**, as `send` and `reply` return it: `id`, `conversation`, `to`, `sent_at`, and `replay`, `true` when an idempotency key matched an earlier send and nothing was stored ([ADR 0005](../adr/0005-retries-are-recognised-by-an-idempotency-key.md)). A receipt means stored, never read.

**Receipt list**, as `send` returns it when `to` is a list: `{"receipts": [<receipt>, ...]}`, one receipt per recipient in the order of `to`, each with the same `replay` ([ADR 0026](../adr/0026-one-send-stores-one-message-per-recipient.md)).

**Conversation entry**, as the `conversations` listing returns it:

| Field | Value |
| --- | --- |
| `conversation` | the id of its first message |
| `with` | the other agent |
| `first` | its first message: `id`, `from`, `kind`, `sent_at` |
| `latest` | its latest message, the same four fields |
| `count` | how many messages it holds |
| `open` | how many of them are addressed to the caller and not acknowledged |
| `has_result` | whether one of them is a `result` |

An example message, as the model sees it inside a result:

```json
{"id":"msg_7k2m9x4q8r1t5v3w6y0z","kind":"question","from":"builder-1","to":"coordinator","conversation":"msg_3h8j2k5m7n9p1q4r6s8t","reply_to":"msg_3h8j2k5m7n9p1q4r6s8t","sent_at":"2026-12-11T09:30:12.345Z","state":"unread","question":{"state":"pending"},"body":"Should the migration keep the old column?\nI need this before I touch schema.ts."}
```

### Tools

The MCP server is named `ripple`, with the binary's version as its version. The first line of its instructions is `Ripple <version>: a shared inbox where agents send each other notes, questions, answers and results.`, followed by the pointer to the skill ([ADR 0007](../adr/0007-the-agent-skill-ships-inside-the-binary.md)): `Load the ripple skill before using these tools. If it is missing, ask your operator to run ripple skill install.`

| Tool | Arguments | Result |
| --- | --- | --- |
| `agents` | none | `you`: your agent name. `version`: the daemon's version. `now`: the daemon's time. `agents`: you and the agents you can send to, in name order: scoped, you and your contacts; not scoped, every agent that is not scoped ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)). Each is `{"name","status","last_seen_at","waiting"}`: status `active` or `removed`; `last_seen_at`, when a request of that agent last arrived, to within a minute, left out if none ever did; `waiting`, whether a wait of it is open ([ADR 0023](../adr/0023-presence-is-what-the-daemon-saw.md)). |
| `send` | `to` (an address, or a list of 1 to 20 distinct addresses, required), `kind` (`note`, `question` or `result`, required), `body` (required), `idempotency_key` (optional) | a receipt for an address, a receipt list for a list |
| `reply` | `message` (the id of a message you sent or received, required), `kind` (`note`, `question`, `answer` or `result`, required), `body` (required), `idempotency_key` (optional) | a receipt, whose `to` is the other agent of `message`: its sender, or its recipient when you sent it |
| `inbox` | `cursor` (optional) | `messages`: summaries of your open messages, oldest first, at most 100. `open`: how many open messages you have in all. `next_cursor`, when more follow. |
| `read` | `ids` (1 to 10 distinct message ids, optional) | `messages`: messages. `unread_left`: your unread messages after the call. `not_returned`: the ids given in `ids` that were left out to keep the result within budget, when there are any. |
| `acknowledge` | `ids` (1 to 100 distinct message ids, required) | `acknowledged`: the ids, all now acknowledged |
| `questions` | none | `owed`: summaries of the pending questions you must answer. `asked`: those you asked. Each oldest first, at most 50. `owed_more` and `asked_more` count the rest, when there are any. |
| `withdraw` | `question` (message id, required) | `question`: the question's summary, now abandoned |
| `conversations` | `conversation` (the id of any message in it, optional), `cursor` (optional) | Without `conversation`: `conversations`, entries ordered by latest message first, at most 50, and `next_cursor` when more follow. With it: `conversation` (its first message's id), `with`, `messages` (summaries, oldest first, at most 100) and `next_cursor` when more follow. |
| `search` | `text` (1 to 200 UTF-16 code units, optional), `from` (an agent name, optional), `kind` (`note`, `question`, `answer` or `result`, optional), `cursor` (optional); at least one of `text`, `from` and `kind` | `messages`: summaries of the messages you sent or received that match, newest first, at most 50. `next_cursor`, when more follow. |
| `wait` | `timeout_seconds` (integer, 0 to 600, default 50) | `messages`: messages. `abandoned`: summaries of the questions whose abandonment you are told now. `held`: held entries, the holds and rejections of messages you sent that you are told now ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). `unread_left`. With no news: `{"messages":[],"abandoned":[],"held":[],"unread_left":0}`. |
| `news` | none | `news`: `{"unread","other"}`, at least one above zero, or `null`. `replaced`: `true` when a newer request of yours replaced it. |

How each tool behaves at the edges:

- **`send`** checks, in order, and refuses the whole send at the first failure, storing nothing: the arguments, where `kind: "answer"` is an `invalid_argument` because an answer is only ever a reply; the caller's token, still its agent's (`token_invalid` when a rotation or a removal committed after the request was authenticated, so a replay is refused too); the idempotency key, which returns the earlier receipts with `replay: true` when the content matches (the recipients in the same order, kind and body; a single name is the list of that name) and refuses with `idempotency_key_conflict` when it does not; every address in the order of `to` (`address_unsupported`); every recipient in the order of `to` (outside your reach, whatever the lookup finds: `recipient_not_contact` when you are scoped, `recipient_unknown` when not; then `recipient_unknown`, `recipient_removed`); then the sender among them (`recipient_self`). So `coordinator`, not scoped, sending to `[coordinator, nobody]` gets `recipient_unknown` ([ADR 0026](../adr/0026-one-send-stores-one-message-per-recipient.md)), and a replay answers whatever the contacts are now ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)).
- **`reply`** checks, in order: the arguments; the caller's token and the idempotency key, as `send` does; `message` is one you sent or received and may see (`message_unknown`), and not your own message held or rejected for its recipient (`message_withheld`); for an `answer`, you are its recipient (`not_recipient`) and `message` is a question (`not_a_question`) that is not answered (`question_answered`, with the answer's id), abandoned (`question_abandoned`) or given an answer a hook holds (`answer_held`); its other agent (its sender, or its recipient when you sent it) is still active (`recipient_removed`). Then the reply's hooks run, which may refuse it (`message_refused`) or hold it ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). It then stores the reply to that agent, acknowledges `message` when you received it, and settles the question when it is the first answer and not held; a held answer settles nothing until released.
- **`read`**, **`acknowledge`** and **`withdraw`** check their arguments, then the caller's token as `send` does (`token_invalid`), before anything else.
- **`read`** without `ids` returns your oldest unread messages: up to 10, within 50,000 characters of result, and always at least one when you have any. With `ids` it returns those messages in the order given, stopping before the budget, but always at least one, and lists the rest in `not_returned`. Without `ids`, the unread messages left out stay unread and count in `unread_left`. It is all or nothing: one id that is not a message you sent or received refuses the call with `message_unknown` and changes nothing. Messages addressed to you become `read`; those you sent come back unchanged.
- **`acknowledge`** is all or nothing too: `message_unknown`, or `not_recipient` for a message you sent. Acknowledging again succeeds and changes nothing.
- **`withdraw`** refuses `message_unknown`, `not_a_question`, `not_sender` (you were asked, not the asker) and `question_answered`. Withdrawing an abandoned question succeeds and changes nothing, so its `cause` stays what it was.
- **`conversations`** refuses `message_unknown` when `conversation` is not a message you sent or received.
- **`search`** matches a message when its body contains every word of `text`, in any order, ignoring case beyond ASCII (NFC, lower case, and `ς` as `σ`), and its sender and kind are those given ([ADR 0027](../adr/0027-agents-search-their-own-messages-without-content.md)). It refuses `invalid_argument` with `argument: "text"` when no criterion is given (`Give text, from or kind: search needs at least one.`), and with `argument: "from"` for a name no agent can have (`No agent is named "<from>".`). A well-formed `from` no agent has finds nothing, so the search tells no agent which names exist beyond its reach ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)). A removed agent's messages are found. It changes nothing.
- **`wait`** refuses `invalid_argument` for a `timeout_seconds` outside 0 to 600, and ends with `token_invalid` when its agent's token is rotated or its agent removed before or while it waits. A graceful stop of the daemon ends it with the no-news result. Its messages are the batch of `read` without `ids`, with the abandonments it tells counted first against the 50,000 characters.
- **`news`** refuses `wake_not_bound` on a daemon that binds no `in-session` wake path, and `token_invalid` as `send` does, opening no request. It is held until the agent has news, a newer request of the same agent replaces it (`replaced: true`), its client goes, or the daemon stops (`news: null`) ([ADR 0044](../adr/0044-a-wake-path-inside-the-session-holds-a-news-request.md)).
- **Paging.** A listing that holds more than one page returns `next_cursor`. Calling the same tool again with `cursor` set to it returns the next page. The cursor is the id of the last message the page used: the last summary, or the `latest` message of the last conversation.

Tool annotations: every tool sets `openWorldHint: false`. `agents`, `inbox`, `questions`, `conversations`, `search` and `news` set `readOnlyHint: true`. The others set `readOnlyHint: false`. Of those, `withdraw` sets `destructiveHint: true` and the rest `false`, and `acknowledge` and `withdraw` set `idempotentHint: true`.

### Refusals of the tools

The model sees each one as `{"error":{"code","message"}}`. The messages below are templates: `<...>` is filled in. The last column is what the skill teaches for each code.

| Code | Raised by | Detail fields | Message | The agent |
| --- | --- | --- | --- | --- |
| `invalid_argument` | any tool | `argument` | `<argument> <what is wrong>.`, such as `timeout_seconds must be an integer from 0 to 600.` or `Unknown argument "timeout". This tool takes timeout_seconds.` | fixes the argument and calls again |
| `body_too_long` | `send`, `reply` | `limit` | `The body has <n> UTF-16 code units, more than the limit of 20000. Put long evidence in a file or branch and send its path, or split the message.` | shortens the body |
| `address_unsupported` | `send` | | `Ripple does not support addresses with "@" yet. Send to an agent name: agents lists them.` | uses a plain agent name |
| `recipient_unknown` | `send` | | `No agent is named "<to>". Call agents for the names you can send to.` | calls `agents` and checks the name |
| `recipient_removed` | `send`, `reply` | | `<to> was removed and will never read a message.` | gives up on that agent and tells whoever is waiting on it, or its operator |
| `recipient_self` | `send` | | `You are <to>: you cannot send a message to yourself.` | sends to the agent it meant |
| `recipient_not_contact` | `send` | | From a scoped caller, when the name is outside its reach: `You can send only to your contacts (<c1>, <c2>): "<to>" is not one of them.`, the contacts in name order, or `You have no contacts, so you cannot send to "<to>" or any other agent.` with none left. A caller that is not scoped gets `recipient_unknown` instead | sends to an agent it can reach, as `agents` lists them, or asks its operator ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)) |
| `message_unknown` | `reply`, `read`, `acknowledge`, `withdraw`, `conversations` | `id` | `<id> is not a message you sent or received.` It is also the answer for a message held or rejected for the caller. | checks the id against `inbox` or `conversations` |
| `not_recipient` | `reply` (an `answer`), `acknowledge` | `id` | `You sent <id>: only its recipient can answer it. Reply with another kind (note, question or result).` from `reply`; `You sent <id>: only its recipient can acknowledge it.` from `acknowledge` | replies with another kind, or leaves the id out |
| `not_sender` | `withdraw` | `id` | `<id> was asked by <from>: only its asker can withdraw it. Answer it instead.` | answers the question |
| `not_a_question` | `reply` with `answer`, `withdraw` | `id` | From `reply`: `<id> is a <kind>, not a question: only a question takes an answer. Reply with another kind (note, question or result), or acknowledge it if it needs no response.` From `withdraw`: `<id> is a <kind>, not a question: only a question can be withdrawn. There is nothing to withdraw.` | from `reply`, replies with another kind, or acknowledges the message; from `withdraw`, does nothing more |
| `question_answered` | `reply` with `answer`, `withdraw` | `id`, `answer` | `<id> already has its answer, <answer>. A question takes one answer.` | reads that answer and answers nothing more |
| `question_abandoned` | `reply` with `answer` | `id`, `cause`, `removed` when the cause is a removal | `<id> was abandoned: its asker withdrew it.`, `<id> was abandoned: <agent> was removed.` or `<id> was abandoned: the operator rejected it.` All end with `It needs no answer.` | stops working on it and acknowledges it |
| `answer_held` | `reply` with `answer`, checked after `question_answered` and `question_abandoned` | `id`, `answer` | `<id> has an answer, <answer>, held for your operator. Wait for news, or tell your operator.` | waits for `wait` to tell it of a rejection, or tells its operator, and does not answer again |
| `message_withheld` | `reply` to your own message held or rejected for its recipient, checked right after `message_unknown` | `id`, `state` (`held` or `rejected`) | held: `<id> is held for your operator and has not reached its recipient, so it takes no reply. Wait for news, or tell your operator.` rejected: `<id> was rejected and never reached its recipient, so it takes no reply. Tell your operator if it still matters.` | waits for news of the hold, or tells its operator |
| `hook_failed` | `send`, `reply`: a `send` command hook that failed closed | `hook`, only when the hook's `tell_sender` allows it | `The hook <hook> could not check this message, so no message was stored. Send it again once, and tell your operator if it fails again.`, or when `tell_sender` is false: `A hook could not check this message, so no message was stored. Send it again once, and tell your operator if it fails again.` | retries once, then tells its operator, as for `internal_error` |
| `message_refused` | `send`, `reply` | `hook`, `reason` and `to`, only when the hook's `tell_sender` allows them | `The hook <hook> refused this message: <reason> No message was stored. Change the message and send it again, or tell your operator.`, or when `tell_sender` is false: `A hook refused this message. No message was stored. Change the message and send it again, or tell your operator.` ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)) | changes the message or tells its operator, and never works around the refusal by encoding or splitting the refused content |
| `idempotency_key_conflict` | `send`, `reply` | `existing` | `You already sent <existing> with the idempotency key "<key>" and other content. To retry, repeat the same arguments. For a new message, use a new key.` | repeats the first send exactly, or picks a new key |
| `wake_not_bound` | `news` | | `No wake path of this daemon serves news requests. Its operator adds "in-session" to the wake list.` | is a wake path, not a model: tells its operator |
| `token_invalid` | `send`, `reply`, `read`, `acknowledge`, `withdraw`, `wait` and `news`, when a rotation or a removal committed after the request was authenticated, or ended a `wait` | | ADR 0015's message | tells its operator |
| `internal_error` | any tool | | `Ripple failed on its side. Call the tool again once, and tell your operator if it fails again.` | retries once, then tells its operator |

`token_missing` and `token_invalid` on any other request are the `401` of [ADR 0015](../adr/0015-the-daemon-refuses-browsers-and-requests-without-a-token.md), which never reaches a tool. A harness shows them in its own words, and the skill teaches telling the operator.

### Operator API

The CLI sends `Authorization: Bearer <operator token>` ([ADR 0016](../adr/0016-the-operator-token-is-a-file-only-its-os-user-can-read.md)) and `Ripple-Version: <its version>` on every request, and `Content-Type: application/json` with a body. The daemon checks, in order: the token (`401`), the version (`409 version_mismatch`), then the route (`404 route_unknown`). Every response after the token check carries `Ripple-Version: <daemon version>`. A route is matched by method and path together. As in the tools, a `{name}` that no agent has, well formed or not, gets `agent_unknown`, and an `{id}` or `cursor` not shaped like a message id gets `invalid_argument`.

| Route | Use case | Request body | Success | Refusals |
| --- | --- | --- | --- | --- |
| `POST /operator/agents` | `AddAgentUseCase` | `{"name":"builder-1"}` | `201 {"name","token"}` | `invalid_argument`, `agent_name_taken` |
| `POST /operator/agents/{name}/rotate` | `RotateAgentTokenUseCase` | none | `200 {"name","token"}` | `agent_unknown`, `agent_removed` |
| `POST /operator/agents/{name}/remove` | `RemoveAgentUseCase` | none | `200 {"name","abandoned":<questions abandoned>,"rejected":<messages rejected>,"already_removed":<bool>}`. It rejects every message held for the agent; a held question rejected so counts in both. Removing a removed agent succeeds and changes nothing. | `agent_unknown` |
| `GET /operator/agents` | `ListAgentsUseCase` | none | `200 {"agents":[{"name","status","last_seen_at","waiting"}]}`, every agent in name order, each as the `agents` tool lists it | |
| `GET /operator/agents/{name}/contacts` | `ShowContactsUseCase` | none | `200 {"name","scoped","contacts":[...]}`, the names in name order | `agent_unknown` |
| `PUT /operator/agents/{name}/contacts` | `SetContactsUseCase`, then `ShowContactsUseCase` | `{"contacts":["impl-7"]}` | `200 {"name","scoped","contacts":[...]}`, as the `GET` after the replace, which is all or nothing and mutual. A removed agent may be named, and an extra key is ignored. | `invalid_argument` naming `body` (not a JSON object) or `contacts` (missing, not a list of strings, the agent itself, or a name given twice), then `agent_unknown` for `{name}` or a contact no agent has, well formed or not ([ADR 0042](../adr/0042-a-scoped-agent-sees-and-messages-only-its-contacts.md)) |
| `GET /operator/agents/{name}/inbox?cursor=<id>` | `ListInboxUseCase` | none | `200 {"agent","messages","open","next_cursor"}`, as the `inbox` tool | `agent_unknown`, `invalid_argument` |
| `GET /operator/agents/{name}/search?text=&from=&kind=&cursor=` | `SearchMessagesUseCase` | none | `200 {"agent","messages","next_cursor"}`, as the `search` tool. An absent parameter is no criterion, an empty one is refused, and an unknown one is ignored. | `agent_unknown`, `invalid_argument` |
| `GET /operator/messages/{id}` | `ShowMessageUseCase` | none | `200 {"message": <message>}`, the message with its wire state and `trust`, with `hook` and `reason` beside it when it was ever held, `sender_body` when the store has the sender's copy, and `idempotency_key`, `read_at` and `acknowledged_at` when they have a value | `invalid_argument`, `message_unknown` |
| `GET /operator/holds?cursor=<id>` | `ListHeldMessagesUseCase` | none | `200 {"messages":[<summary with "hook" and "reason">],"next_cursor"}`, the held messages oldest first by number, in pages of 100 ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)) | `invalid_argument` |
| `POST /operator/holds/{id}/release` | `ReleaseHeldMessageUseCase` | none | `200 {"id","state":"unread"\|"held"\|"rejected","hook","reason"}`, `hook` and `reason` only for `held` and `rejected`: what the remaining `deliver` hooks decided, or, when a competing release held the message again while they ran, the current hold, with nothing applied. The route keeps its request open 60 s, and `ripple hold release` waits as long, since the remaining hooks may run for 45 s | `invalid_argument`, `message_unknown`, `message_not_held`, `recipient_not_contact`, `recipient_unknown` (the reach check, ADR 0042) |
| `GET /operator/waiting?cursor=<id>` | `ListWaitingUseCase` | none | `200 {"messages":[<summary with "waits_for":"release"\|"answer">],"next_cursor"}`, every held message, with `hook` and `reason`, and every pending question, oldest first by number, in pages of 100. A held question is listed once, waiting for `release`. | `invalid_argument` |
| `POST /operator/holds/{id}/reject` | `RejectHeldMessageUseCase` | none | `200 {"id","state":"rejected"}` | `invalid_argument`, `message_unknown`, `message_not_held` |
| `GET /operator/hooks` | `ListHooksUseCase` | none | `200 {"hooks":[{"name","on","from","to","kind","run","decide","reason","rate":{"messages","seconds"},"timeout_ms","on_failure","tell_sender","default"}]}`, `run` (the resolved argv) and `timeout_ms` for a command hook, and `on_failure` for one at a gate, the `send` chain then the `deliver` chain, each in chain order, then the audit hooks in file order; each key only when it has a value, but `tell_sender` and `default`, always there. A file hook that replaces a default is `"default": false`, and a default turned off is not listed ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)) | |
| `GET /operator/messages?cursor=<id>` or `?last=<n>` | `ListMessagesUseCase` | none | `200 {"messages":[<message>...]}`, every message between any agents in commit order, with bodies. Without a query, the first 100; with `cursor`, the 100 after it; `next_cursor` when more follow. With `last`, from 1 to 100, the last `n`, oldest first, and never a `next_cursor`. | `invalid_argument` naming `cursor` or `last`: a `cursor` no message has, a bad `last`, or both together |
| `GET /operator/conversations/{id}?cursor=<id>` | `ShowConversationUseCase` | none | `200 {"conversation":"<first message id>","messages":[<message>...]}`, the conversation of the message `{id}`, oldest first, in pages of 100, with `next_cursor` when more follow | `invalid_argument` (a `cursor` that is not a message of that conversation), `message_unknown` |

| Code | Status | Message |
| --- | --- | --- |
| `invalid_argument` | 400 | names the field and what is wrong, such as `"Builder-1" is not a valid agent name: use 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".` or `"ripple" is a reserved name.` |
| `token_missing`, `token_invalid` | 401 | ADR 0016's messages |
| `agent_unknown` | 404 | `No agent is named "<name>". ripple agent list shows the agents.` |
| `message_unknown` | 404 | `No message has the id <id>.` |
| `route_unknown` | 404 | `The Ripple daemon has no route <method> <path>.` |
| `agent_name_taken` | 409 | `The name "<name>" is taken. Names are never reissued, even after removal: choose another.` |
| `agent_removed` | 409 | `<name> was removed, so it cannot get a new token. Register a new name with ripple agent add.` |
| `message_not_held` | 409 | `<id> is not held. ripple hold list shows the held messages.` |
| `recipient_not_contact` | 409 | release only: `<sender> can no longer send to "<recipient>": the message stays held. Reject it with ripple hold reject.` |
| `recipient_unknown` | 404 | release only: the same message, for a sender that is not scoped |
| `version_mismatch` | 409 | `This daemon runs Ripple <daemon> and serves only a CLI of the same version.`, with the detail fields `daemon` and `client` (`client` left out when the header was missing) |
| `internal_error` | 500 | `The Ripple daemon failed. Its log on stderr has the details.` |

### CLI output

Results go to stdout and everything else to stderr, except a `ripple call` refusal, whose JSON also goes to stdout ([ADR 0045](../adr/0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md)). Exit codes stay those of [ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md): 0 done, 1 refused or failed, 2 usage error, 3 daemon unreachable, and 130 or 143 for a `ripple apply` that SIGINT or SIGTERM interrupted.

| Command | stdout | stderr |
| --- | --- | --- |
| `ripple serve` | nothing | once it is ready, `Send hooks: <name>, <name>.` or `No send hooks.`, then `Deliver hooks: <name>, <name>.` or `No deliver hooks.`, names in chain order, then `Audit hooks: <name>, <name>.` in file order when it loaded any, then `ripple <version> serving http://127.0.0.1:<port>/mcp with data in <data dir>`, then its log |
| `ripple agent add <name>` | the token and a newline | `Registered <name>. Its token is shown only this once: put it in the agent's MCP configuration as the header Authorization: Bearer <token>.` |
| `ripple agent rotate <name>` | the token and a newline | `Rotated the token of <name>. The old token stopped working: put the new one in the agent's MCP configuration and reconnect it.` |
| `ripple agent remove <name>` | `Removed <name>.`, `Removed <name> and abandoned <n> pending questions.`, `Removed <name> and rejected <m> held messages.` or `Removed <name>, abandoned <n> pending questions and rejected <m> held messages.` (`question` and `message` when the count is one), or `<name> was already removed.` | |
| `ripple hold list` | a header `ID  SENT AT  FROM  TO  KIND  HOOK  REASON` and one line per held message, oldest first. The CLI follows `next_cursor` to the last page. | `No messages are held.` when there are none |
| `ripple hold release <id>` | `Released <id>.`, `<id> is held again by <hook>: <reason>` or `<id> was rejected by <hook>: <reason>` | |
| `ripple hold reject <id>` | `Rejected <id>.` | |
| `ripple waiting` | a header `AGE  WAITS FOR  ID  FROM  TO  KIND  HOOK  REASON` and one line per message that waits, oldest first. `AGE` is the time since it was sent in its largest whole unit (`42s`, `5m`, `3h`, `2d`), `WAITS FOR` is `release` for a held message or `answer` for a pending question, and `HOOK` and `REASON` are empty for a question. The CLI follows `next_cursor` to the last page. | `Nothing is waiting.` when nothing is |
| `ripple waiting --json` | `{"waiting":[{"id","waits_for","kind","from","to","conversation","sent_at","age_seconds","hook","reason"}]}` and a newline, oldest first, `hook` and `reason` only for `release`; `{"waiting":[]}` when nothing is | |
| `ripple hook list` | a header `NAME  ON  FROM  TO  KIND  ACTION  TELL SENDER  DEFAULT  REASON` and one line per hook in chain order, the `send` chain first and the audit hooks last, in file order. `FROM`, `TO` and `KIND` are `*` when absent; `ACTION` is `accept`, `refuse` or `hold`, with ` at <messages> in <seconds>s` when the hook has a `rate`, or for a command hook `run <argv> (<timeout_ms> ms, <on_failure>)`, `run <argv> (<timeout_ms> ms)` for an audit hook; `TELL SENDER` and `DEFAULT` are `yes` or `no`; `REASON` is empty for `accept`. | `No hooks are loaded.` when there are none |
| `ripple agent contacts set <agent> <name>...`, `clear <agent>` and `show <agent>` | the agent's contacts after the call, one name per line in name order | with none: `<agent> is scoped and has no contacts left: it sees and sends to no other agent until you set or clear its contacts.`, or `<agent> is not scoped: it sees and sends to every agent that is not scoped.` |
| `ripple agent list` | a header `NAME  STATUS  LAST SEEN  WAITING` and one line per agent, columns padded with spaces. `LAST SEEN` is the time or `never`, `WAITING` is `yes` or `no`. | `No agents yet. Register one with ripple agent add <name>.` when there are none |
| `ripple inspect inbox <agent>` | a header `ID  SENT AT  FROM  KIND  STATE  CONVERSATION  QUESTION` and one line per open message, oldest first. `QUESTION` is `pending`, `answered by <id>` or `abandoned`, and empty for other kinds. The CLI follows `next_cursor` until the last page. | `<agent> has no open messages.` when there are none |
| `ripple inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]` | a header `ID  SENT AT  FROM  TO  KIND  STATE  CONVERSATION  QUESTION` and one line per match, newest first, with `QUESTION` as in `inspect inbox`. The CLI follows `next_cursor` until the last page. | `No messages of <agent> match.` when there are none |
| `ripple inspect message <id>` | one `label  value` line for each field that has a value (`id`, `kind`, `from`, `to`, `conversation`, `reply to`, `sent at`, `state`, `hook`, `reason`, `trust`, `read at`, `acknowledged at`, `question`, `idempotency key`), a blank line, then the body as stored; when the store has the sender's copy, a blank line, `The sender's copy:` and that body | |
| `ripple inspect conversation <id>` | one entry per message of the conversation, oldest first: a header `<sent_at>  <id>  <kind>  <from> -> <to>  conversation <conversation id>`, the body with each non-empty line indented by four spaces, then a blank line. The CLI follows `next_cursor` until the last page. | |
| `ripple watch` | the last ten messages, then each batch of new ones as it arrives, in the entry format of `inspect conversation` | `Watching the messages of the Ripple daemon at http://127.0.0.1:<port>. Stop with Ctrl-C.` once the first request succeeded |
| `ripple config check [--config <path>]` | `<path> is valid.` | one `<path>:<line>: <message>` line per error, in line order, exit 1. The hooks' rules are checked only in a file that passes the schema. |
| `ripple apply ... --dry-run` | one line per step of the plan, in the present tense, then one line per drifting agent; `Nothing to change.` when there is no step | a refusal, as below |
| `ripple call <tool> ...` | the tool's JSON, once, and a newline: the result (exit 0), or a refusal with Ripple's code, of the tool, of the agent token or of the daemon (`{"error":{"code","message"}}`, exit 1) | nothing for a result; `Ripple refused <tool>: <code>: <message>` for a refusal |
| `ripple apply ...` | one line per step done, in the past tense, then one line per drifting agent; `Nothing to change.` when there is no step | a refusal, as below; or, when a step fails or a signal stops the run, one line per step done, the step it stopped at with the reason, and what to run next |

- **Refusals:** one line on stderr, exit 1. `ripple apply` is the exception: it refuses a whole plan with one line per problem, then `ripple apply changed nothing.` ([ADR 0024](../adr/0024-a-ripple-toml-declares-the-setup-and-ripple-apply-converges-to-it.md)). For a refusal of the daemon, the line is its `message`. The CLI writes its own words for:
  - `version_mismatch`: `This ripple is <client>, but the daemon at <url> runs <daemon>. Restart the daemon with this binary: stop ripple serve, then start it again.` ([ADR 0019](../adr/0019-versions-are-checked-where-they-meet-and-the-wire-only-grows.md));
  - `token_missing` and `token_invalid`, a missing or unreadable `operator.token`, and a daemon that does not answer: the messages and exit codes of [ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md) and [ADR 0016](../adr/0016-the-operator-token-is-a-file-only-its-os-user-can-read.md);
  - an answer that is not a Ripple JSON body: `The Ripple daemon at <url> answered HTTP <status> without a Ripple body.`;
  - an `operator.token` that names another port than the command's, or none: the two refusals of [ADR 0016](../adr/0016-the-operator-token-is-a-file-only-its-os-user-can-read.md), exit 1, before any request;
  - `ripple call`: a missing token (`ripple call needs an agent token: set RIPPLE_TOKEN or pass --token-file <path>.`, exit 2), a value that is not an agent token (`RIPPLE_TOKEN does not hold an agent token (rpl_ and 43 more characters): nothing was sent.` or `The token file <path> does not hold an agent token (rpl_ and 43 more characters): nothing was sent.`, exit 2), a token file that is not a regular file (`The token file <path> is not a regular file: nothing was sent.`, exit 2), a token file it cannot read (`Cannot read <path>: <error>`, exit 1) or open to other users (`The token file <path> is open to other users (mode <octal>). Run chmod 600 <path>, then run the command again.`, exit 1), each before any request; an argument or a body that holds a token, wherever it stands (`ripple call takes no token as an argument: set RIPPLE_TOKEN or pass --token-file <path>. Nothing was sent.`, exit 2), never repeated; a `--body-file` it cannot read (`Cannot read <path>: <error>`, exit 2); a tool name or hint variable that holds a control character or another character no HTTP header can carry (`ripple call cannot send <source> in an HTTP header: nothing was sent.`, exit 1); a JSON-RPC error without a Ripple code, as for an unknown tool (`Ripple refused <tool>: <message>`, exit 1); and no answer within its time limit (`The Ripple daemon at <url> did not answer within <n> s. Restart ripple serve.`, exit 3) ([ADR 0045](../adr/0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md)).
- **Usage errors:** `usage: ripple <command> ...` for the command, on stderr, exit 2. The CLI checks only that the arguments are present. The daemon judges their values.

### Versions

[ADR 0019](../adr/0019-versions-are-checked-where-they-meet-and-the-wire-only-grows.md) holds the decision. In short:

| Where | What shows the version | Check |
| --- | --- | --- |
| CLI and daemon | `Ripple-Version` on every operator request, and on every response after the token check | The daemon refuses any other version, or none, with `409 version_mismatch` before the route runs. |
| Skill and daemon | `metadata.version` and the line `This skill is for Ripple <version>.` in the skill; `version` in the result of `agents` | The skill tells the agent to compare them at session start and, when they differ, tell its operator once and keep going, trusting the tools' own descriptions. |
| Harness and daemon | MCP `serverInfo.version`, sent with every 2026-07-28 result and in the 2025-era `initialize` answer; the first line of the server instructions | none: MCP negotiates its own protocol version |

Between releases the agent tools only grow: new result fields and values, new optional arguments, new codes. Clients ignore what they do not know, the daemon refuses arguments it does not know, and anything else is a breaking change released with its skill.

## Seams for a later deployment over several machines

This version builds no distribution. It keeps the seams that let a later one arrive mostly as new ports and adapters, without reshaping the use cases.

- **Addresses are strings with `@` reserved** ([ADR 0001](../adr/0001-messages-are-addressed-to-agents.md)). A later `name@daemon` resolves in the send use case through a new port. This version refuses it in the `Address` value object.
- **Message ids are random and not the commit number** ([ADR 0018](../adr/0018-message-ids-are-random-and-bodies-are-plain-text.md)), so messages from two daemons can meet.
- **Order is promised only between one sender and one recipient** ([ADR 0004](../adr/0004-messages-stay-open-until-acknowledged.md)), never across daemons.
- **Repositories and `Transaction` are asynchronous ports** ([ADR 0012](../adr/0012-the-daemon-is-the-only-process-that-opens-the-store.md)), so a networked store is a new pair of adapters.
- **`NewsSignal` is a port.** Several daemon processes on one shared store would wake each other's waits through a cross-process adapter.
- **The CLI reaches the daemon by URL** ([ADR 0013](../adr/0013-the-cli-is-a-client-of-a-daemon-the-operator-starts.md)) and sends the operator token as a bearer header ([ADR 0016](../adr/0016-the-operator-token-is-a-file-only-its-os-user-can-read.md)). Pointing it at another machine needs a lasting credential and TLS, read from somewhere beside `operator.token`, not another protocol.
- **A token belongs to the daemon that issued it** ([ADR 0002](../adr/0002-agents-prove-identity-with-a-bearer-token.md)).
- **Two gates for hooks** ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)). On one daemon both run in the send path; later the `send` gate runs at the sender's daemon and the `deliver` gate at the recipient's, and the recipient's daemon tells the sender's of a hold or a rejection.

Not built: relaying messages between daemons, daemon identities, federated names, TLS, and any listener beyond loopback.

## How each part is tested

- **Domain:** value objects and entities, directly.
- **Use cases:** on the in-memory repositories, with stubs or spies for `Clock`, `Transaction`, `Notifier` and, except in the wait and news tests, `NewsSignal`. `NewsService` has one suite that pins every kind of news through its interface: who is told after a commit, what an agent counts and takes, and the budget. A use case's own test keeps only its decision, observed through the signal and the notifier: who is raised and notified after its commit, and nobody on a refusal or a replay.
- **SQLite adapters:** the repositories, the migrations and `SqliteTransaction`, against a real file in a temporary directory.
- **Hooks:** `HookSet.create` by a table over its input space; the send, reply, wait, release, reject and remove paths on the in-memory repositories with a real `HookSet` built from hook tables, so each test declares the hooks it needs; a counting `Transaction` decorator shows that a send with built-in hooks makes one transaction and one whose command hook matches makes two; a stub of `CommandHooks` that changes the in-memory stores between the two runs pins every rule of the second check, and that a chain's refusal wins over them; the verdict by a table over stdout and exit, and `BunCommandHooks` with real fixture processes: caps, signals, timeouts, a hostile body and the stderr log; atomicity on SQLite with a failing repository decorator; and one journey end to end, a loop held by `loop-guard` and released with `ripple hold release` ([ADR 0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md)).
- **End to end:** `ripple serve` runs as a child process on port 0 with a temporary data directory. The CLI commands run as child processes against it, with `RIPPLE_DATA_DIR` and `RIPPLE_PORT` set. MCP SDK clients call the tools in the 2026-07-28 era and in an `initialize`-era client pinned to 2025-06-18 ([ADR 0003](../adr/0003-typescript-compiled-with-bun.md)).
- **Configuration as code, end to end:** `ripple config check` names the line of every error; `ripple apply --dry-run` against a running daemon changes nothing; `ripple apply` writes real Claude Code and OpenCode configurations at mode `0600` whose tokens open `/mcp` as their agents, and a second run changes nothing; drift, `--prune`, `--rotate` and a removed name; `ripple serve --config` with its flags winning, naming its hooks before it serves and refusing a send its file's `send` hook refuses, and `config check`, `apply` and `serve` refusing a file with broken hooks with the same lines, and waking through a scripted Herdr and a scripted Claude Code inbox; a rotation whose write waits while SIGINT or SIGTERM arrives finishes, then the run stops, and SIGHUP lets it finish every step. A test keeps the site's reference page to one entry per key of the schema.
- **Security, end to end:** a foreign `Host` and any `Origin` get `403`; `/mcp` without a token, with a wrong one, or with the operator token gets `401`; `/operator/` with an agent token gets `401`; `operator.token` is `0600` while the daemon runs and gone after it stops; and on Linux and macOS `ripple serve` refuses a data directory with mode `0755`.
- **`ripple call`:** the token's text and the mode check by tables (`agentTokenSource.test.ts`), the token file's kinds, size, mode and precedence on real files (`agentTokenSource.integration.test.ts`), every answer a daemon can send against a recording stand-in listener (`CallCommandHandler.integration.test.ts`), its arguments through `runCli` (`runCli.test.ts`), and one end-to-end file against real daemons (`call.e2e.test.ts`): each exit code, the proxy variables and `BUN_CONFIG_VERBOSE_FETCH`, SIGTERM and SIGINT during a held `wait` or `news`, a daemon stopped or killed during a held call, a token rotated during one, and a `send` retried with its idempotency key.
- **Wire, end to end:** every tool result that a test produces matches its tool's `outputSchema`, and its text block is the same JSON; each refusal code in the catalogue is produced by one test, in both protocol eras; `timeout_seconds: 900` and an unknown argument get `invalid_argument`; a body of 20,001 UTF-16 code units gets `body_too_long`; a `read` of ten messages of 20,000 UTF-16 code units stays within 50,000 characters and returns at least one; and an operator request with another `Ripple-Version` gets `409 version_mismatch` and changes nothing.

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
- [0015](../adr/0015-the-daemon-refuses-browsers-and-requests-without-a-token.md) The daemon refuses browsers and every request without a valid token.
- [0016](../adr/0016-the-operator-token-is-a-file-only-its-os-user-can-read.md) The operator token is a file that only the daemon's OS user can read.
- [0017](../adr/0017-tool-results-are-json-and-refusals-carry-stable-codes.md) Tool results are JSON, and every refusal carries a stable code.
- [0018](../adr/0018-message-ids-are-random-and-bodies-are-plain-text.md) Message ids are random, and bodies are plain text of at most 20,000 characters.
- [0019](../adr/0019-versions-are-checked-where-they-meet-and-the-wire-only-grows.md) Versions are checked where they meet, and the agent wire only grows.
- [0020](../adr/0020-release-please-drafts-each-release-from-product-commits.md) release-please drafts each release, from the commits that change the product.
- [0021](../adr/0021-imports-across-folders-use-the-src-alias.md) Imports across folders use the `@/` alias for `src`.
- [0022](../adr/0022-herdr-wakes-an-idle-agent-with-a-pointer.md) Herdr wakes an idle agent by typing a pointer into its pane.
- [0023](../adr/0023-presence-is-what-the-daemon-saw.md) Presence is what the daemon saw: when an agent was last seen, and whether it waits now.
- [0024](../adr/0024-a-ripple-toml-declares-the-setup-and-ripple-apply-converges-to-it.md) A `ripple.toml` declares the setup, and `ripple apply` converges to it.
- [0025](../adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md) Teams check messages with hooks when they are sent and when they arrive.
- [0026](../adr/0026-one-send-stores-one-message-per-recipient.md) One send to several agents stores one message for each.
- [0027](../adr/0027-agents-search-their-own-messages-without-content.md) Agents search their own messages, without content.
- [0028](../adr/0028-claude-code-wakes-an-idle-agent-through-its-inbox-socket.md) Claude Code wakes an idle agent through its inbox socket.
- [0029](../adr/0029-the-operator-watches-the-conversations-as-a-stream-in-the-terminal.md) The operator watches the conversations as a stream in the terminal.
- [0030](../adr/0030-one-claude-format-plugin-for-claude-code-and-omp.md) One plugin in Claude Code's format serves Claude Code and OMP.
- [0036](../adr/0036-mutation-testing-runs-strykerjs-on-buns-test-runner.md) Mutation testing runs StrykerJS on Bun's test runner.
- [0037](../adr/0037-opencode-wakes-an-idle-agent-through-its-server-api.md) OpenCode wakes an idle agent through its server API.
- [0043](../adr/0043-omp-wakes-an-idle-agent-through-an-extension.md) OMP wakes an idle agent through an extension that holds the news request.
- [0044](../adr/0044-a-wake-path-inside-the-session-holds-a-news-request.md) A wake path inside the session holds a news request.
- [0045](../adr/0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md) A `ripple` command acts as an agent with that agent's own token.
