# Public contract review, 2026-12-13

The 1.0 gate's review of every public surface, issue #503 (epic #97). After 1.0 the agent wire only grows (ADR 0019), so each item gets one verdict now: **keep**, **fix (non-breaking)** or **fix (breaking)**. The contract this record reviews is what the same issue freezes in `src/shared/tests/e2e/fixtures/public-contract.json`:
1. the agent tools, as a real daemon lists them: each tool's `name`, `inputSchema`, `outputSchema` and `annotations`, not its `title` or `description`, which are prose for the model as a refusal's `message` is (ADR 0017: "The code is the contract, and the message is for the model");
2. every refusal code Ripple can put on the wire, and the HTTP status and JSON-RPC code of each `/mcp` request refusal;
3. the CLI's `--help` text and the usage error of each command group;
4. the exit codes.

The operator HTTP routes stay out: ADR 0019 says "The operator API makes no promise across releases".

**Sources.** Code and docs are pinned to `main` at 9439453 (release 0.8.0). "Snapshot" means the contract file as the e2e test `src/shared/tests/e2e/publicContract.e2e.test.ts` generated it from a daemon and the CLI built from 9439453 plus this branch's commit "refactor(shared): give refusal and exit codes a list" (the code lists became arrays; no behaviour changed). The file on this branch's head also holds the `--help` order that "fix(cli): order the help as the commands group" fixed, and the exits of `ripple --help` and of `ripple agent list` with no daemon, added after review; every other part is as 9439453 serves it. Code locations are `file:line` at 9439453. GLOSSARY.md and ADRs 0013, 0014, 0017, 0019, 0042, 0044 and 0045 are the rules each item is checked against.

**Counts.** The snapshot lists 12 tools, 28 refusal codes (the 24 of `RefusalCode`, `src/shared/domain/DomainError.ts:2`, plus `token_missing`, `internal_error`, `version_mismatch` and `route_unknown`), 25 entries in `--help` (23 commands, `--version` and `--help`), 14 flags and 6 exit codes (`src/shared/infrastructure/cli/CommandFailure.ts:4`). The tables below have 12 tool rows, 28 code rows, 25 command rows, one row for the `--help` note, 14 flag rows and 6 exit-code rows, plus cross-cutting rows for the checks that span tools.

**Not snapshotted: the detail fields of a refusal** (`argument`, `id`, `hook`, `reason`, `existing`, `daemon`, `client`, and so on). They are reviewed below, but no runtime source lists them per code: a `DomainError` takes any `details` object (`src/shared/domain/DomainError.ts`), so a snapshot would have to provoke every refusal. They stay frozen by ADR 0019's rule and by review.

## Summary

- **No breaking fix.** One candidate, `news` returning `null`, contradicts ADR 0017's "never sent as `null`"; **keep**, decided by the lead, with ADR 0017 amended to name the exception (row C9).
- **Non-breaking fixes:** the `--help` order (rows H-watch, H-note); `internal_error` as a tool error, missing from tools.md (row `internal_error`); `invalid_argument` missing under `agents` in tools.md (rows `agents`, `invalid_argument`); ADR 0017 naming the `news` exception (row C9).
- **Known starting cases:** `agent_blocked` and `too_many_requests` are test fixtures, not Ripple codes (row F1, F2). `token_missing`, `wake_not_bound` and `recipient_not_contact` have no skill row on purpose (their rows). The operator codes are in no reference page, which is correct (row C11). `--config` on the operator commands is in a note, not their usage lines: keep (row X-config).

## Agent tools

Each row checks the tool's name (ADR 0014: one lowercase word, no `_`, the glossary's verb or noun), its arguments and result fields (ADR 0017: lowercase `snake_case`, one word where clear), ADR 0017's schema rules (input closed, output open, no output `enum`, object root), its annotations, and tools.md: every argument, every result field and every code it can return listed under the tool. A message summary's fields are documented once under `inbox` ("Each message is a summary"), and every other tool points to it.

Evidence for the documentation checks: a script over the snapshot and `website/src/content/docs/reference/tools.md` listed, per tool, the input and output property names (at every depth) that neither the tool's section nor the `inbox` section names in backticks or as a JSON key. It found none.

| Tool | Verdict | Reason | Evidence |
| --- | --- | --- | --- |
| `acknowledge` | keep | `ids` 1-100, unique message ids; result `acknowledged`. Hints `idempotentHint: true`, `destructiveHint: false`: acknowledging twice changes nothing more. Codes `invalid_argument`, `message_unknown`, `not_recipient`, `token_invalid` all listed in tools.md | snapshot; `src/messaging/application/AcknowledgeMessagesUseCase.ts:32` (`checkCaller`); tools.md `## acknowledge` |
| `agents` | keep | no arguments; `you`, `version`, `now`, `agents[]` (`name`, `status`, `last_seen_at`, `waiting`). Read-only. **Fix (non-breaking):** any argument is refused with `invalid_argument` (`callTool` runs `refuseUnknownArguments` for every tool), but tools.md listed no refusal under `agents`; `ripple call agents '{"x":1}'` on a daemon of this branch answered `{"error":{"code":"invalid_argument","message":"Unknown argument \"x\". This tool takes no arguments.","argument":"x"}}`. Fixed in the commit "docs(site): say what may change in the CLI" | snapshot; `src/messaging/infrastructure/mcp/McpTool.ts:47`; tools.md `## agents` |
| `conversations` | keep | `conversation`, `cursor`: both message ids, the cursor named as in `inbox` and `search`. The result has two shapes (the list, or one conversation's `messages`), so its schema lists no `required`: an open schema, allowed by ADR 0017. See C7 | snapshot; tools.md `## conversations` |
| `inbox` | keep | `cursor`; `messages`, `open`, `next_cursor`. Read-only | snapshot; tools.md `## inbox` |
| `news` | keep (see C9) | no arguments; `news` (`unread`, `other`) and `replaced`. Not for the model: the skill row says "Not for you" (ADR 0044). `news: null` is C9. Codes `invalid_argument`, `token_invalid`, `wake_not_bound` listed | snapshot; `src/messaging/infrastructure/mcp/NewsToolHandler.ts:18`; `src/messaging/application/AwaitNewsUseCase.ts:27` |
| `questions` | keep | no arguments; `owed`, `asked`, `owed_more`, `asked_more`. It pages by count, not by cursor: it returns the first questions of each list and counts the rest, so no `cursor` to align | snapshot; tools.md `## questions` |
| `read` | keep | `ids` 1-10 (see C1); `messages` with `trust` and `body`, `unread_left`, `not_returned`. Not idempotent: without `ids` a second call returns the next unread, so no `idempotentHint` is right | snapshot; `src/messaging/application/ReadMessagesUseCase.ts:41`; tools.md `## read` |
| `reply` | keep | `message`, `kind` (4 kinds, `answer` included), `body`, `idempotency_key`; receipt `id`, `conversation`, `to`, `sent_at`, `replay`, the same receipt as `send`. Its 14 codes are listed; `recipient_not_contact` is not among them because a reply opens no new pair (ADR 0042: "`reply` is unchanged") | snapshot; `src/messaging/application/ReplyToMessageUseCase.ts:137`; tools.md `## reply` |
| `search` | keep | `text`, `from`, `kind`, `cursor`; `messages`, `next_cursor`. `from` carries the agent-name pattern; see C8 for `send`'s `to` | snapshot; tools.md `## search` |
| `send` | keep | `to` (a name or 1-20 names), `kind` (3 kinds), `body`, `idempotency_key`; one receipt or `receipts`. The output root has `anyOf` of two `required` sets: still an object root, open. Its 11 codes are listed | snapshot; `src/messaging/application/SendMessageUseCase.ts:137`; tools.md `## send` |
| `wait` | keep | `timeout_seconds` (0-600, default 50; the name is ADR 0017's own exception, which OMP reads), `acknowledge`; `messages`, `abandoned`, `held`, `unread_left` | snapshot; ADR 0017 "Names on the wire"; tools.md `## wait` |
| `withdraw` | keep | `question`; the withdrawn `question` summary. `destructiveHint: true` (it abandons the question for good), `idempotentHint: true` | snapshot; `src/messaging/application/WithdrawQuestionUseCase.ts:42`; tools.md `## withdraw` |

### Cross-cutting checks of the tools

| # | Item | Verdict | Reason | Evidence |
| --- | --- | --- | --- | --- |
| C1 | `ids` bounds differ: `read` 1-10, `acknowledge` 1-100 | keep | the same name, type and item pattern; the bound differs on purpose, since `read` returns bodies against the 50,000-character result budget (ADR 0008) and `acknowledge` returns only ids. The skill and tools.md state both bounds | snapshot; SKILL.md tools table ("up to 10", "up to 100") |
| C2 | Message ids everywhere: `message`, `question`, `conversation`, `cursor`, `ids[]` | keep | every one carries the same pattern `^msg_[0-9a-hjkmnp-tv-z]{20}$` | snapshot |
| C3 | Paging: `cursor` in, `next_cursor` out, in `inbox`, `conversations`, `search` | keep | same names and types in all three; `questions` pages by count (its row) | snapshot |
| C4 | `kind` | keep | `send` accepts `note`, `question`, `result`; `reply` and `search` add `answer`. Output `kind` is an open string (ADR 0017) | snapshot |
| C5 | Timestamps `sent_at`, `last_seen_at`, `now` | keep | all ISO-8601 strings, all `_at` but `now`, a one-word name (ADR 0017) | snapshot; tools.md examples |
| C6 | `idempotency_key` | keep | the same pattern `^[A-Za-z0-9._:-]{1,128}$` in `send` and `reply`, optional in both | snapshot |
| C7 | ADR 0017's schema rules | keep | every input schema has `additionalProperties: false`; no output schema has it or a string `enum` at any depth; every output root is `type: object`. The unit test `src/shared/tests/unit/publicContract.test.ts` now checks all three over the snapshot | snapshot; that test |
| C8 | `send.to` has no agent-name pattern while `search.from` has one | keep | `to` must reach `Address.create`, which refuses an address with `@` as `address_unsupported` (the skill's row: "Send to a plain agent name") before any name check; a pattern would let a schema-checking client (OpenCode checks before it calls, ADR 0017) hide that refusal behind its own text. Adding a pattern later is a narrowing, so breaking | `src/messaging/domain/value-objects/Address.ts:13`, `:24` |
| C9 | `news` returns `"news": null` when it ends with no news, against ADR 0017's "A field with no value is left out, never sent as `null`" | **keep**, decided by the lead; and **fix (non-breaking)**: amend ADR 0017 to name the exception | ADR 0044 chose `{"news":null,"replaced":true}` on purpose, and the OMP extension and the in-session wake paths of 0.7.0 and 0.8.0 read it; leaving the field out would be a removed required field for them, so breaking, for no model's benefit (no model calls `news`). The amendment keeps the rule true | `src/messaging/infrastructure/mcp/NewsToolHandler.ts:18`; ADR 0044 "What it answers"; tools.md `## news` ("It is `null` when the call ends with no news"). Amended in the commit "docs(adr): freeze the CLI and name the contract test" |
| C10 | Annotations | keep | read-only tools carry `readOnlyHint: true` and no other hint; writers carry `readOnlyHint: false`, `destructiveHint: false` but `withdraw` (true), `idempotentHint: true` only on `acknowledge` and `withdraw`; `openWorldHint: false` everywhere: Ripple reaches no outside system | snapshot |
| C11 | Operator codes (`agent_name_taken`, `agent_unknown`, `agent_removed`, `message_not_held`, `route_unknown`, `version_mismatch`) are in no reference page; cli.md quotes their messages | keep | no agent tool returns them, and the operator routes make no promise (ADR 0019); the CLI prints a refusal's message, not its code (ADR 0017: "The CLI prints its message"). They are catalogued in the overview's "Wire format" and frozen in the snapshot, since a code "keeps its meaning forever and is never reused" (ADR 0019) on every surface | `grep -c` per code: each has 1 to 8 hits in `docs/architecture/overview.md`, 0 in tools.md and cli.md |

## Refusal codes

Surfaces: **tool** = an agent tool's error; **request** = a `/mcp` request refusal; **operator** = the operator API. "Skill" says whether `skills/ripple/SKILL.md`'s "When a call is refused" table (line 135) has a row. A code without a row is covered by the skill's line under the table: "A `code` not in this table: act on its message".

| Code | Surfaces | Verdict | Reason | Evidence |
| --- | --- | --- | --- | --- |
| `address_unsupported` | tool (`send`) | keep | documented under `send`; skill row | `Address.ts:13` |
| `agent_name_taken` | operator | keep | C11 | `src/messaging/application/AddAgentUseCase.ts:23` |
| `agent_removed` | operator | keep | C11; the agent-facing twin is `recipient_removed` | `src/messaging/domain/entities/Agent.ts:41` |
| `agent_unknown` | operator | keep | C11. Two agent tools call `findNamed`, `inbox` (`ListInboxUseCase.ts:23`) and `search` (`SearchMessagesUseCase.ts:49`), but with the caller's own name, which its token resolved; agents are never deleted, since "Removed agents are found" (`AgentLookupService.ts:10`), so an authenticated caller cannot reach it. `search`'s `from` never reaches `findNamed`: a malformed name is `invalid_argument` and a well-formed unknown one finds nothing (`SearchMessagesUseCase.ts:17-23`). On a daemon of this branch, `search` with `from: "nobody"` answered `{"messages":[]}` and with `from: "Bad!"` `invalid_argument` naming `from` | `src/messaging/application/AgentLookupService.ts:22` |
| `answer_held` | tool (`reply`) | keep | documented; skill row | `src/messaging/domain/entities/Message.ts:905` |
| `body_too_long` | tool (`send`, `reply`) | keep | documented; skill row | `src/messaging/domain/value-objects/Body.ts:22` |
| `hook_failed` | tool (`send`, `reply`) | keep | documented; skill row; detail `hook` | `src/messaging/application/HookGateService.ts:113` |
| `idempotency_key_conflict` | tool (`send`, `reply`) | keep | documented; skill row; detail `existing` | `src/messaging/domain/value-objects/IdempotencyKey.ts:32` |
| `internal_error` | request (500, -32603), tool, operator | **fix (non-breaking)** | the request refusal is in tools.md's "Refusals of every call" and the skill has a row, but tools.md never says a tool error can carry it, as `toolRefusal` returns for any unexpected failure; one sentence under the table, as `token_invalid` already has | `src/messaging/infrastructure/mcp/toolResults.ts:37`; `src/shared/infrastructure/daemon/requestRefusals.ts:74`; `OperatorController.ts:356`. Fixed in the commit "docs(site): say what may change in the CLI" of this branch |
| `invalid_argument` | tool (every tool), operator | keep | every tool section lists it once `agents`'s is added (row `agents`); skill row; detail `argument` names it | `src/messaging/infrastructure/mcp/McpTool.ts:47`; `toolArguments.ts:15` |
| `message_not_held` | operator | keep | C11 | `Message.ts:621` |
| `message_refused` | tool (`send`, `reply`) | keep | documented; skill row; details `hook`, `reason`, `to` | `HookGateService.ts:126` |
| `message_unknown` | tool, operator | keep | documented under `acknowledge`, `read`, `reply`, `withdraw`, `conversations`; skill row; detail `id` | `src/messaging/application/MessageLookupService.ts:18` |
| `message_withheld` | tool (`reply`) | keep | documented; skill row | `Message.ts:849` |
| `not_a_question` | tool (`reply`, `withdraw`) | keep | documented; skill row covers both tools | `Message.ts:955` |
| `not_recipient` | tool (`reply`, `acknowledge`) | keep | documented; skill row | `Message.ts:968` |
| `not_sender` | tool (`withdraw`) | keep | documented; skill row | `Message.ts:363` |
| `question_abandoned` | tool (`reply`) | keep | documented under `reply`; skill row. `withdraw` never returns it: withdrawing an abandoned question changes nothing (`Message.ts:357-377`); only `reply`'s answer check reaches it | `Message.ts:916` |
| `question_answered` | tool (`reply`, `withdraw`) | keep | documented; skill row; detail `answer` | `Message.ts:943` |
| `recipient_not_contact` | tool (`send`) | keep, no skill row | ADR 0042: the agent cannot fix it and must not route around it, so "act on its message" (tell the operator) is the whole instruction; ADR 0017 amended to say so | `src/messaging/domain/value-objects/Reach.ts:38`; ADR 0017 Consequences |
| `recipient_removed` | tool (`send`, `reply`) | keep | documented; skill row | `Agent.ts:75` |
| `recipient_self` | tool (`send`) | keep | documented; skill row | `Message.ts:760` |
| `recipient_unknown` | tool (`send`) | keep | documented; skill row | `Address.ts:24` |
| `route_unknown` | operator (404) | keep | C11 | `OperatorController.ts:203` |
| `token_invalid` | request (401, -32001), tool, operator | keep | documented in both places; skill row | `src/shared/infrastructure/daemon/DaemonRequestHandler.ts:66`; `src/messaging/domain/value-objects/AgentToken.ts:30` |
| `token_missing` | request (401, -32001), operator | keep, no skill row | it never reaches a model as a tool result: a harness without the header gets no tools at all, which the skill covers ("If the `ripple` tools are missing, or the harness says the server refused its token", SKILL.md:161) | `DaemonRequestHandler.ts:54`; `requestRefusals.ts:42` |
| `version_mismatch` | operator (409) | keep | C11; ADR 0019 defines it, with details `daemon` and `client` | `OperatorController.ts:182` |
| `wake_not_bound` | tool (`news`) | keep, no skill row | only `news` returns it, and the skill tells the model never to call `news` ("Not for you"); the wake paths that call it handle it themselves | `src/messaging/application/AwaitNewsUseCase.ts:27`; SKILL.md tools table |

**Request refusals of `/mcp`** (the snapshot's `refusals.requests`, read from the wire except `internal_error`, which the test takes from `answerInternalError`): `403`/`-32000` with no `data.code` for an `Origin` header or a non-loopback `Host`; `401`/`-32001` for `token_missing` and `token_invalid`; `500`/`-32603` for `internal_error`. Verdict: keep; they equal tools.md's table row for row.

**Codes that are not Ripple's:**

| # | Code | Verdict | Reason | Evidence |
| --- | --- | --- | --- | --- |
| F1 | `agent_blocked` | keep out of the contract | Herdr's own refusal, which the Herdr client test fakes; Ripple logs it and sends nothing (ADR 0022) | `src/wake/tests/integration/SocketHerdrClient.integration.test.ts:79` |
| F2 | `too_many_requests` | keep out of the contract | the stand-in daemons of the integration tests answer it once a test passes its request budget, so a request loop fails instead of hanging; no `src/` file outside tests writes it | `src/shared/tests/integration/standInDaemon.ts:25`; `inProcessDaemon.ts:48`; `grep -rn too_many_requests src --include='*.ts' \| grep -v /tests/` prints nothing |

## Commands

Each row checks that the `--help` line and the command's own usage line say the same thing (the snapshot's `cli.usage` holds each group's usage error), and that cli.md has the command. Every usage error exits `2` with its usage on stderr and nothing on stdout (snapshot).

| Command | Verdict | Reason | Evidence |
| --- | --- | --- | --- |
| `serve` | keep | help line equals `ripple serve --bogus`'s usage line | snapshot; cli.md `## ripple serve` |
| `agent add <name>` | keep | equal to `ripple agent`'s usage | snapshot; cli.md |
| `agent rotate <name>` | keep | same | snapshot; cli.md |
| `agent remove <name>` | keep | same | snapshot; cli.md |
| `agent list` | keep | same | snapshot; cli.md |
| `agent contacts set <agent> <name>...` | keep | equal to `ripple agent contacts`'s usage | snapshot; cli.md |
| `agent contacts clear <agent>` | keep | same | snapshot; cli.md |
| `agent contacts show <agent>` | keep | same | snapshot; cli.md |
| `hold list` | keep | equal to `ripple hold`'s usage | snapshot; cli.md |
| `hold release <id>` | keep | same | snapshot; cli.md |
| `hold reject <id>` | keep | same | snapshot; cli.md |
| `hook list` | keep | equal to `ripple hook`'s usage | snapshot; cli.md |
| `inspect inbox <agent>` | keep | equal to `ripple inspect`'s usage | snapshot; cli.md |
| `inspect message <id>` | keep | same | snapshot; cli.md |
| `inspect conversation <id>` | keep | same | snapshot; cli.md |
| `inspect search <agent> [--text] [--from] [--kind]` | keep | same; its flags mirror the `search` tool's arguments | snapshot; cli.md |
| H-watch: `watch` | **fix (non-breaking)** | its usage line is right, but `--help` lists it between `inspect conversation` and `inspect search`, splitting the `inspect` group; moved after `inspect search`. Wording and order only | `src/shared/infrastructure/cli/runCli.ts:41`. Fixed in the commit "fix(cli): order the help as the commands group" |
| `call <tool> …` | keep | equal to `ripple call`'s usage | snapshot; cli.md `## ripple call` |
| `config check [--config <path>]` | keep | equal to `ripple config`'s usage | snapshot; cli.md |
| `apply …` | keep | equal to `ripple apply --bogus`'s usage | snapshot; cli.md |
| `skill install [--dir <path>]...` | keep | equal to `ripple skill`'s usage | snapshot; cli.md |
| `skill print` | keep | same | snapshot; cli.md |
| `wake install omp [--dir <path>]...` | keep | equal to `ripple wake`'s usage | snapshot; cli.md |
| `--version` | keep | cli.md `## ripple --version` | snapshot |
| `--help` | keep | prints the text the snapshot holds; an unknown command prints the same text on stderr with exit 2 | `runCli.ts:649`; snapshot (`ripple bogus`) |
| H-note: "agent, hold, hook and inspect commands take --config <path>…" | **fix (non-breaking)** | the note stands between `--version` and `--help`, so it reads as a note on them; moved to the end, after `--help`. Wording and order only | `runCli.ts:52-53`. Fixed with H-watch, in the same commit |

## Flags

Each flag has one entry in cli.md's "Flags", which names every command that takes it.

| Flag | Verdict | Reason | Evidence |
| --- | --- | --- | --- |
| X-config: `--config <path>` | keep | the same name and form on `serve`, `config check`, `apply`, and the operator commands. The operator commands show it only in the `--help` note, not their usage lines; adding it to 15 usage lines would lengthen each for a flag the note and cli.md already state, and a `--config` with no path prints `usage: ripple agent\|hold\|hook\|inspect <command> --config <path>`. `ripple watch` does not take it, as cli.md says: adding it is additive, so it can come after 1.0 | `runCli.ts:53`; cli.md `### --config` |
| `--port <n>` | keep | `serve` only, as cli.md says; other commands read `RIPPLE_PORT` | cli.md |
| `--data-dir <path>` | keep | `serve` only; other commands read `RIPPLE_DATA_DIR` | cli.md |
| `--wake <name>` | keep | `serve` only, repeatable; values in cli.md | cli.md |
| `--dir <path>` | keep | the same form, repeatable, on `skill install` and `wake install omp` | snapshot; cli.md |
| `--dry-run` | keep | `apply` only | cli.md |
| `--prune` | keep | `apply` only | cli.md |
| `--rotate <name>` | keep | `apply` only, repeatable | cli.md |
| `--text <words>` | keep | `inspect search`; the `search` tool's `text` | cli.md |
| `--from <agent>` | keep | `inspect search`; the `search` tool's `from` | cli.md |
| `--kind <kind>` | keep | `inspect search`; the `search` tool's `kind` | cli.md |
| `--body-file <path>` | keep | `call` only | cli.md |
| `--body-stdin` | keep | `call` only | cli.md |
| `--token-file <path>` | keep | `call` only | cli.md |

## Exit codes

| Code | Verdict | Reason | Evidence |
| --- | --- | --- | --- |
| `0` | keep | done | `CommandFailure.ts:4`; cli.md "Exit codes" |
| `1` | keep | refused or failed | same |
| `2` | keep | usage error; every usage error in the snapshot exits 2 | same; snapshot |
| `3` | keep | no daemon reached, or none answered in time | same |
| `130` | keep | SIGINT ended `apply` or `call` (ADR 0024) | same |
| `143` | keep | SIGTERM ended `apply` or `call` | same |

## The skill against the contract

| Item | Verdict | Reason | Evidence |
| --- | --- | --- | --- |
| The tools of "Reaching the tools" | keep | exactly the snapshot's 12 tools | the unit test `src/skill/tests/unit/skillContract.test.ts` |
| The arguments the tools table names | keep | each tool's names equal its input schema's properties | same test |
| The kinds | keep | "Kinds" lists `note`, `question`, `answer`, `result`: `send`'s enum plus `answer` for `reply` | same test |
| The refusal table's codes | keep | all 19 are snapshot codes. Codes without a row: `token_missing`, `wake_not_bound`, `recipient_not_contact` (their rows above) and the operator codes, which no tool returns | same test |
