---
title: Configuration file
description: Every key of ripple.toml, the harness configuration that ripple apply writes for each harness, and how the file is checked.
sidebar:
  order: 4
---

Since 0.3.0. `ripple.toml`, the [configuration file](/ripple/learn/configuration-as-code/#configuration-file), declares a daemon's settings, its agents with the harness configuration of each, where the agent skill is installed, and since 0.7.0 the hooks that check messages. [`ripple config check`](/ripple/reference/cli/#ripple-config-check) checks it, [`ripple apply`](/ripple/reference/cli/#ripple-apply) brings the daemon and the harness configurations in line with it, and [`ripple serve --config`](/ripple/reference/cli/#ripple-serve) takes the daemon's settings and hooks from it. [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/) walks through a whole setup.

```toml
#:schema https://ivanzamarro.github.io/ripple/schemas/ripple.schema.json
version = 1

[daemon]
port = 7475
data_dir = "~/.local/share/ripple"

[[agent]]
name = "coordinator"
harness = "claude-code"
mcp_config = ".ripple/coordinator.mcp.json"

[[agent]]
name = "builder-1"
harness = "opencode"
mcp_config = "../app/opencode.json"

[skill]
install = ["user"]
```

The file is TOML 1.0. No key holds a token, so the file can be kept in version control.

- **Paths.** A relative path is relative to the folder that holds the file. A path that starts with `~/` is relative to your home directory. The file means the same from any working directory.
- **Unknown keys** are refused, so a mistyped key never goes unnoticed.
- **The schema.** [`ripple.schema.json`](https://ivanzamarro.github.io/ripple/schemas/ripple.schema.json) describes every key. The `#:schema` comment on the first line lets an editor with a TOML language server, such as Taplo or the Even Better TOML extension, complete and check the file as you type. The schema on this site follows `main`: `ripple config check` with your own binary has the final word.

## `version`

```toml
version = 1
```

Required. The version of the [configuration file](/ripple/learn/configuration-as-code/#configuration-file)'s format. Only `1` exists. Later releases add optional keys and values without changing it, and a binary refuses a key or a value it does not know.

## `[daemon]`

Optional. The [daemon](/ripple/learn/agents-and-addresses/#daemon)'s settings. `ripple serve --config` runs the daemon with them, and `ripple apply` reaches the daemon with them. Since 0.7.0, `ripple agent`, `ripple hold`, `ripple hook` and `ripple inspect` reach it with them too, given [`--config`](/ripple/reference/cli/#--config). For each one, a flag wins over an environment variable, and an environment variable wins over the file:

| Setting | `ripple serve` takes it from | `ripple apply` takes it from |
| --- | --- | --- |
| Port | [`--port`](/ripple/reference/cli/#--port), [`RIPPLE_PORT`](/ripple/reference/cli/#ripple_port), `port`, then 7475 | [`RIPPLE_PORT`](/ripple/reference/cli/#ripple_port), `port`, then 7475 |
| Data directory | [`--data-dir`](/ripple/reference/cli/#--data-dir), [`RIPPLE_DATA_DIR`](/ripple/reference/cli/#ripple_data_dir), `data_dir`, then the default | [`RIPPLE_DATA_DIR`](/ripple/reference/cli/#ripple_data_dir), `data_dir`, then the default |
| Waking | [`--wake`](/ripple/reference/cli/#--wake), then `wake` | `wake` |

Other commands, such as `ripple watch`, read no configuration file. `ripple agent`, `ripple hold`, `ripple hook` and `ripple inspect` read one only when [`--config`](/ripple/reference/cli/#--config) names it, since 0.7.0. Without it, when the file sets a port or a data directory, set [`RIPPLE_PORT`](/ripple/reference/cli/#ripple_port) and [`RIPPLE_DATA_DIR`](/ripple/reference/cli/#ripple_data_dir) to match before you run them. Since 0.6.1, one aimed at another port than the daemon's sends nothing and names the port to set: see [Refusals](/ripple/reference/cli/#refusals).

### `port`

```toml
[daemon]
port = 7475
```

The [daemon](/ripple/learn/agents-and-addresses/#daemon)'s port on `127.0.0.1`, from 1 to 65535. `ripple apply` writes the MCP URL `http://127.0.0.1:<port>/mcp` into every harness configuration. Since 0.7.0, it writes no URL into a [`plugin`](#harness) agent's token file.

### `data_dir`

```toml
[daemon]
data_dir = "~/.local/share/ripple"
```

The [daemon](/ripple/learn/agents-and-addresses/#daemon)'s data directory, where it keeps every inbox and its operator token. The default is `$XDG_DATA_HOME/ripple` (by default `~/.local/share/ripple`) on Linux and macOS, and `%LOCALAPPDATA%\ripple` on Windows.

### `wake`

```toml
[daemon]
wake = ["herdr", "claude-code"]
```

Since 0.7.0. How the daemon [wakes](/ripple/learn/waiting-and-waking/#wake) an idle agent: a list of the values below, in order of precedence. One value works as a list of one, as `wake = "herdr"` does. For each news the daemon wakes the agent through the first value in the list that reaches it, and through no other: see [Wake](/ripple/learn/waiting-and-waking/#wake). The values are `herdr`, or since 0.5.0 `claude-code`, or since 0.7.0 `opencode`, or since 0.7.0 `in-session`, as `ripple serve --wake` takes them:

- `herdr`: the daemon wakes an idle agent in its Herdr pane, and `ripple apply` adds the two Herdr headers to every harness configuration. Since 0.7.0, it adds them to no [`plugin`](#harness) agent's token file, whose plugin sends them. See [Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/).
- `claude-code`: since 0.5.0, the daemon wakes an idle Claude Code agent through its session's inbox socket, and `ripple apply` adds the `headersHelper` that reports the socket to every Claude Code configuration. Since 0.7.0, it adds none to a [`plugin`](#harness) agent's token file, whose plugin's server sends the socket header. OpenCode and OMP have no such inbox, so their configurations get nothing extra. See [Wake agents in Claude Code](/ripple/guides/wake-agents-in-claude-code/). Since 0.7.0. Do not list `claude-code` in `wake` for native Windows Claude Code sessions, whose inbox needs a token Ripple never sends; WSL 2 works. See [Platforms](/ripple/guides/wake-agents-in-claude-code/#platforms).
- `opencode`: since 0.7.0, the daemon wakes an idle OpenCode agent through its session on OpenCode's shared background service. OpenCode sends the session on every tool call, so `ripple apply` adds nothing to any harness configuration for it. See [Wake agents in OpenCode](/ripple/guides/wake-agents-in-opencode/).
- `in-session`: since 0.7.0, the daemon answers the [news requests](/ripple/learn/waiting-and-waking/#news-request) that a wake path inside an agent's session holds, and `ripple apply` adds nothing to any harness configuration for it. The path calls the [`news`](/ripple/reference/tools/#news) tool, which the daemon refuses unless this value is in the list.

`ripple apply` takes waking only from this key: applied with a file that has no `wake`, it rewrites every harness configuration without those additions, even for a daemon started with `ripple serve --wake`.

Since 0.7.0. `ripple config check` refuses a `wake` that is an empty list, that repeats a value, that names another value, or that has another type:

- `daemon.wake must not be empty.`
- `daemon.wake must not repeat "herdr".`
- `daemon.wake must be "herdr", "claude-code", "opencode" or "in-session".`, or, for an item of a list, `daemon.wake[<index>] must be "herdr", "claude-code", "opencode" or "in-session".`, where `<index>` counts the items from `0`.
- `daemon.wake must be a string or an array.`

Since 0.7.0. With a list, `ripple apply` adds what every listed value needs to each entry: with `["herdr", "claude-code"]`, a Claude Code entry holds the two Herdr headers and the `headersHelper`, and an OpenCode or OMP entry the two Herdr headers. The order of the list changes no entry.

## `[[agent]]`

One table per [agent](/ripple/learn/agents-and-addresses/#agent), each with the three keys below. Two agents cannot share a name or a harness configuration. Paths are compared ignoring case and how an accent is composed, on every system, because both spellings name one file on macOS's file systems: `A.json` and `a.json`, or a `é` typed as one character and as `e` with a combining accent, as a path copied from Finder is.

### `name`

```toml
[[agent]]
name = "builder-1"
```

The agent's name: 1 to 32 lowercase letters, digits and `-`, starting with a letter and not ending with `-`. `ripple` is reserved. A name is never reissued: once its agent is removed, `ripple apply` refuses to register it again. See [Agent name and Address](/ripple/learn/agents-and-addresses/#agent-name-and-address).

### `harness`

```toml
[[agent]]
harness = "opencode"
```

The [harness](/ripple/learn/agents-and-addresses/#harness) the agent runs in, which decides the format of its harness configuration:

| `harness` | The file `mcp_config` names | Where the entry goes |
| --- | --- | --- |
| `claude-code` | the file given to `claude --mcp-config`, or a project's `.mcp.json` | `mcpServers.ripple` |
| `opencode` | a project's `opencode.json` | `mcp.servers.ripple` |
| `omp` | Since 0.4.0. A project's `.omp/mcp.json` | `mcpServers.ripple`, in Claude Code's format |
| `plugin` | Since 0.7.0. The token file: the agent's token and a newline, which the session reads as `RIPPLE_TOKEN`. It is not JSON | Nowhere: `ripple apply` writes no `ripple` entry and installs no skill copy for it, since the [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp) brings both. [`install`](#install) leaves out the folders a plugin session reads, as [Install the agent skill](/ripple/guides/install-the-agent-skill/#skip-the-copy-where-the-plugin-runs) says |

The first three values each write the configuration format that a real run verified: Claude Code 2.1.345 and OpenCode 2.4.1 in [the first real run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/first-increment), and OMP 19.4.11 in [the OMP run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/omp-opencode). Since 0.7.0, `plugin` writes a token file instead, and [the plugin run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/plugin) verified that a session reads its token from `RIPPLE_TOKEN`.

A value's format never changes. When a harness changes its format in a way its older releases cannot read, Ripple adds a new value for the new format, and the old value keeps writing the old one.

### `mcp_config`

```toml
[[agent]]
mcp_config = ".ripple/coordinator.mcp.json"
```

The [harness configuration](/ripple/learn/configuration-as-code/#harness-configuration) that `ripple apply` writes for the agent. It holds the agent's token, so keep it out of version control. Since 0.7.0, for a [`plugin`](#harness) agent it is the token file, which holds the token alone, so the rules below about JSON and the `ripple` entry do not apply to it. `ripple apply` changes only the `ripple` entry: every other key and server in the file stays. It rewrites the file when it differs from what `ripple apply` writes, or is open to other users. On Linux and macOS it writes the file at mode `600`, and creates missing folders with mode `700`. It refuses a file that is not valid JSON or not a JSON object, so a file with comments is never overwritten, and a folder its user may not write. A path that names a folder, ending in `/`, `.` or `..`, is refused, and so is one the system itself cannot follow. Since 0.7.0, `ripple config check` refuses the folder too, with `agent[0].mcp_config names a folder: declare a file in it.`. A path that is a symbolic link keeps its link: `ripple apply` writes the file it leads to. Two agents may not lead to one file, whatever their paths.

`ripple apply` replaces the `ripple` entry whole, so a `headers` or `headersHelper` you wrote in that entry does not survive.

The entry is the one [Connect a harness](/ripple/guides/connect-a-harness/) shows for [Claude Code](/ripple/guides/connect-a-harness/#claude-code), [OpenCode](/ripple/guides/connect-a-harness/#opencode) and [OMP](/ripple/guides/connect-a-harness/#omp), with the daemon's URL and the agent's token. With `herdr` in [`wake`](#wake), it also holds the two headers of [Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/#2-tell-ripple-which-pane-each-agent-is-in). Since 0.5.0, with `claude-code` in [`wake`](#wake), a Claude Code entry also holds the `headersHelper` of [Wake agents in Claude Code](/ripple/guides/wake-agents-in-claude-code/#2-tell-ripple-where-each-session-listens).

## `[skill]`

Optional. Where `ripple apply` installs the agent [skill](/ripple/learn/agents-and-addresses/#skill) embedded in the binary. Without it, `ripple apply` installs no skill.

### `install`

```toml
[skill]
install = ["user", "../app/.agents/skills"]
```

Required in the table. [Skill](/ripple/learn/agents-and-addresses/#skill) folders. `"user"` stands for `~/.agents/skills` and `~/.claude/skills`, the two folders that [`ripple skill install`](/ripple/reference/cli/#ripple-skill-install) writes by default. Any other entry is a folder, as `ripple skill install --dir` takes it. `ripple apply` writes `<folder>/ripple/SKILL.md` where that file differs from the binary's skill.

## `[[hook]]`

Since 0.7.0. Optional. The hooks that check messages, one table each. A hook checks a message at one gate: `send`, as its sender sends or replies, or `deliver`, before its recipient gets it. Each gate runs its default hooks first, then the file's hooks in file order; a file hook named after a default hook runs at its own place instead. A hook with [`decide`](#decide) decides once its filters match the message and, when it has a [`rate`](#rate), once the two agents reach it: `accept` lets the message through the rest of that gate, `refuse` refuses the whole send, and `hold` keeps the message from its recipient until the operator [releases](/ripple/learn/handling-messages/#release) or [rejects](/ripple/learn/handling-messages/#reject) it. Since 0.8.0, a hook with [`run`](#run) decides by the answer of its program instead. A refusal or a hold ends its gate. A message passes its send hooks, then its deliver hooks, once for each recipient. Since 0.8.0, a hook can instead run at an [audit point](#on), after a change is stored: an [audit hook](/ripple/learn/handling-messages/#audit-hook) records the change and never changes the message, so it takes `run`, optionally `timeout_ms`, and the filters, and no decision.

```toml
[[hook]]
name = "outside"
on = "send"
to = "external-*"
decide = "refuse"
reason = "No messages leave the team."

[[hook]]
name = "review"
on = "deliver"
from = "builder-*"
kind = "result"
decide = "hold"
reason = "A lead checks results first."
```

Unless its file turns it off, every daemon runs the default hook `loop-guard` first among its deliver hooks: it holds a message between two agents that exchange too many messages too fast, as [Messages held for the operator](/ripple/learn/handling-messages/#messages-held-for-the-operator) says. A file hook named `loop-guard` replaces it, with that hook's own keys, at its own place in the file. [`off`](#off) turns it off. [`ripple hook list`](/ripple/reference/cli/#ripple-hook-list) lists the hooks a daemon runs, and [`ripple serve`](/ripple/reference/cli/#ripple-serve) names them when it starts.

Each snippet below is a fragment: it shows one key, and [`off`](#off)'s also shows the name it needs. A whole table also needs [`name`](#name-1), [`on`](#on), and [`decide`](#decide) or [`run`](#run), unless it is an `off` table.

`ripple config check` checks the rules below only in a file that passes the schema: a file with a schema error shows those errors alone. Since 0.8.0, an `on` that is neither a gate nor an audit point is an unknown value, refused as any other.

### `name`

```toml
[[hook]]
name = "review"
```

Required. The hook's name, unique in the file: 1 to 32 lowercase letters, digits and `-`, starting with a letter and not ending with `-`. A hook named after a default hook replaces it.

### `on`

```toml
[[hook]]
on = "deliver"
```

Required, unless [`off`](#off) is set. The hook point the hook checks: one of the two gates, `send`, which can refuse the message, or `deliver`, which can refuse or hold it.

Since 0.8.0, an audit point is the other kind of hook point. The hook runs after the change that the point names is stored, and cannot change the message:

- `sent`: a message is stored, unread or held, by a send or a reply;
- `refused`: a send is refused by a hook, or by a hook that failed closed, and no message is stored;
- `held`: a message is held;
- `released`: the operator releases a held message;
- `rejected`: a held message is rejected, by the operator, by the removal of its agent, or by a hook on release;
- `read`: an agent reads an unread message;
- `acknowledged`: an agent acknowledges a message or replies to it, or a [`wait`](/ripple/reference/tools/#wait) with `acknowledge` takes a note or an answer. A question or a result that such a wait takes is `read`.

### `from`

```toml
[[hook]]
from = "builder-*"
```

The senders the hook checks: an [agent name](/ripple/learn/agents-and-addresses/#agent-name-and-address), or the start of one followed by `*`, which matches every agent whose name starts with it. A bare `*` matches every agent. Without it, the hook checks every sender.

### `to`

```toml
[[hook]]
to = "external-*"
```

The recipients the hook checks, written as [`from`](#from). A send to several agents is checked once for each recipient, and a refusal for any of them refuses the whole send.

### `kind`

```toml
[[hook]]
kind = "result"
```

The [kind](/ripple/learn/messages-and-kinds/#kind) of message the hook checks: `note`, `question`, `answer` or `result`. Without it, the hook checks every kind.

### `run`

```toml
[[hook]]
name = "scan"
on = "deliver"
run = ["/home/ada/hooks/scan", "--strict"]
```

Since 0.8.0. The program a command hook runs on each message it matches, as an argv array: at least one element, none of them empty, and never a shell string. The first element names the program. When it holds a `/` or a `\`, it is a path, resolved from the folder that holds the file, or from your home directory with `~/`, as every path of the file is. Otherwise it is a command that Ripple looks up among the absolute entries of the `PATH` of the process that reads the file. Either way the hook runs the program it found. A table needs one of `run` and [`decide`](#decide), not both.

`ripple config check`, `ripple apply` and `ripple serve --config` refuse a `run` that names no program, at the line of `run`, with one of these messages, where `<index>` counts the `[[hook]]` tables from `0`:

- `hook[<index>].run names <path>, which does not exist.`
- `hook[<index>].run names <path>, which is a folder, not a program.`
- `hook[<index>].run names <path>, which is not executable.`
- `hook[<index>].run names <path>, which cannot be read.`
- `hook[<index>].run names <command>, which is not on PATH.`

Each control or format character of the name prints as a space.

The program reads one JSON object on stdin, then end of file: the daemon's `ripple` version, the hook's `hook` name, its gate as `on`, and the `message` with its `id`, `kind`, `from`, `to`, `conversation` and `body`, plus `reply_to` and `trust` when they are set. The object comes on one line, and is shown on several below, with `<version>` standing for the version `ripple --version` prints:

```json
{
  "ripple": "<version>",
  "hook": "scan",
  "on": "deliver",
  "message": {
    "id": "msg_3h8j2k5m7n9p1q4r6s8t",
    "kind": "result",
    "from": "builder-1",
    "to": "coordinator",
    "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
    "body": "The parser change is ready for review."
  }
}
```

At a gate, the program answers with its exit status:

- exit `0` with nothing but whitespace on stdout allows the message on to the next hook of its gate;
- exit `0` with one JSON object allows it on the same way, as `{"decision":"allow"}`, optionally with a rewritten `body`, or, at `deliver` only, with `"trust":"untrusted"`; it holds the message as `{"decision":"hold","reason":"..."}` at `deliver`, or refuses it as `{"decision":"refuse","reason":"..."}`;
- exit `2` refuses the message, with its stderr as the reason, and its stdout ignored. With nothing on stderr but whitespace, it is a failure: `gave an empty reason`, which [`on_failure`](#on_failure) judges.

Since 0.8.0, the reason of a refusal or a hold reaches the daemon's log and the audit hooks of `refused` and `held`, so a program's reason never quotes what it refused.

Any other outcome is a failure: a program that cannot start, that passes its [`timeout_ms`](#timeout_ms), that prints more than 128 KiB, or that answers outside these rules. At a gate, [`on_failure`](#on_failure) says what a failure does. [ADR 0025](https://github.com/ivanzamarro/ripple/blob/main/docs/adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md) gives the rules and the cause of each failure.

Since 0.8.0. At an audit point, the program reads the same object, with `on` set to the audit point. Its `message` is the audit event, which never has a `body`:

```json
{
  "ripple": "<version>",
  "hook": "ledger",
  "on": "sent",
  "message": {
    "id": "msg_3h8j2k5m7n9p1q4r6s8t",
    "kind": "result",
    "from": "builder-1",
    "to": "coordinator",
    "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
    "sent_at": "2026-12-11T09:30:12.345Z",
    "state": "unread"
  }
}
```

The event has the `id`, `kind`, `from`, `to`, `conversation`, `reply_to` and `trust` of the message, where they are set. A stored message's event adds `sent_at` and `state`, the state that its change stored: a held message's `sent` carries `held`, and a released one's `released` carries `unread`. A `held` event adds `hook` and `reason`. A `refused` event adds `hook` and `reason`, and has neither `state` nor `sent_at`. Its `id` is the one drawn for the gates, and no message with it is stored. The `reason` is the one the refusing or holding hook gave, which is why a gate program's reason never quotes the content it refused.

Since 0.8.0. An audit hook succeeds when its program exits `0`, whatever it prints. Any other exit, `2` included, a signal, a timeout, more than 128 KiB on stdout, or a program that cannot start is a failure: Ripple logs it, and nothing else changes. [`on_failure`](#on_failure) does not apply. The program runs under the same argv rules, working directory, caps and timeout as a command hook at a gate, and its stderr is logged as a deliver hook's is. [`ripple serve`](/ripple/reference/cli/#ripple-serve) lists the lines it writes.

The program runs in the folder that holds the file, with the daemon's environment plus [`RIPPLE_HOOK`](/ripple/reference/cli/#ripple_hook), the hook's name, and [`RIPPLE_ON`](/ripple/reference/cli/#ripple_on), its hook point, and without [`RIPPLE_TOKEN`](/ripple/reference/cli/#ripple_token). [`ripple serve`](/ripple/reference/cli/#ripple-serve) reads the file when it starts, so a change to the file needs a restart.

Put no secret in `run`: any user on the machine can read a program's arguments while it runs, and [`ripple hook list`](/ripple/reference/cli/#ripple-hook-list) shows them; keep `ripple.toml` and each program it runs writable by your user only.

### `decide`

```toml
[[hook]]
decide = "hold"
```

One of `decide` and [`run`](#run) is required, unless [`off`](#off) is set. A hook with `decide` is a built-in hook: it decides for a message it matches, with `accept`, `refuse` or `hold`. `hold` is for `deliver` hooks only. A table with both `decide` and `run` is refused. Since 0.8.0, `decide` is for gates only: an audit hook takes `run`, and a table at an audit point with `decide` is refused.

### `reason`

```toml
[[hook]]
reason = "A lead checks results first."
```

Why the hook refuses or holds, for the sender and the operator. Required with `decide = "refuse"` or `"hold"`, and refused with `accept` and with [`run`](#run). Control characters, line breaks and format characters become spaces, and the reason is cut to 500 UTF-16 code units. A reason with nothing else is refused.

### `rate`

```toml
[[hook]]
rate = { messages = 3, seconds = 600 }
```

The hook decides only once the two agents of the message reach a number of messages in a window: the messages between them, both ways and in any state, with the sends a hook refused, within the last `seconds`. `messages` is a whole number from 1 to 10,000, and `seconds` from 1 to 86,400. A `rate` goes only with `decide`, so a table with `run` is refused with one.

### `timeout_ms`

```toml
[[hook]]
timeout_ms = 2000
```

Since 0.8.0. With [`run`](#run) only. How long the program may take, in milliseconds, as a whole number from `1` to `30000`: `5000` when absent. Past it the hook has failed: at a gate, [`on_failure`](#on_failure) decides, and at an audit point the failure is logged. Since 0.8.1, the time a run waits for one of the daemon's 32 slots counts against it: see [Command hooks at once](/ripple/reference/limits/#command-hooks-at-once). The gates run inside the sender's tool call, so the gate command hooks of one file may take `45000` ms in all, a hook without `timeout_ms` counting as `5000`. Audit hooks do not count toward that sum. A file that goes past that is refused at the first table that takes the sum past it, at its `timeout_ms` line, or at its `[[hook]]` line when it has none, with `hook[<index>].timeout_ms takes the gate command hooks past 45000 ms in all.`

### `on_failure`

```toml
[[hook]]
on_failure = "open"
```

Since 0.8.0. With [`run`](#run) only, at a gate: an audit hook has none, since it changes no message. What a failed command hook does to the message. `closed`, the default, refuses it at `send` with [`hook_failed`](/ripple/reference/tools/#send), and holds it at `deliver`, with the reason `The hook <name> failed: <cause>.`. `open` lets it through, unchanged by that hook. A hook fails in the cases that [`run`](#run) lists; [ADR 0025](https://github.com/ivanzamarro/ripple/blob/main/docs/adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md) names each cause.

### `tell_sender`

```toml
[[hook]]
tell_sender = true
```

Whether the sender sees the hook's name and reason when it refuses or holds the message. Without it, a `send` hook tells the sender, a `deliver` hook does not, and `loop-guard` does. Since 0.8.0, `tell_sender` is for gates only: an audit hook tells the sender nothing, so a table at an audit point with `tell_sender` is refused.

### `off`

```toml
[[hook]]
name = "loop-guard"
off = true
```

Turns a default hook off: `off = true` with the default's name and no other key. `off = false` is refused, and so is a name that no default hook has.

## Errors

`ripple config check`, `ripple apply` and `ripple serve --config` [refuse](/ripple/learn/retries/#refusal) a file with errors, with exit `1`, and print each one as `<path>:<line>: <message>`; [`ripple config check`](/ripple/reference/cli/#ripple-config-check) shows the form and how a TOML syntax error is reported. A key that is missing gets the line of the table that lacks it.
