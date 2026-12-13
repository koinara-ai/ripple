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

The [harness configuration](/ripple/learn/configuration-as-code/#harness-configuration) that `ripple apply` writes for the agent. It holds the agent's token, so keep it out of version control. Since 0.7.0, for a [`plugin`](#harness) agent it is the token file, which holds the token alone, so the rules below about JSON and the `ripple` entry do not apply to it. `ripple apply` changes only the `ripple` entry: every other key and server in the file stays. It rewrites the file when it differs from what `ripple apply` writes, or is open to other users. On Linux and macOS it writes the file at mode `600`, and creates missing folders with mode `700`. It refuses a file that is not valid JSON or not a JSON object, so a file with comments is never overwritten, and a folder its user may not write. A path that names a folder, ending in `/`, `.` or `..`, is refused, and so is one the system itself cannot follow. Since 0.6.2, `ripple config check` refuses the folder too, with `agent[0].mcp_config names a folder: declare a file in it.`. A path that is a symbolic link keeps its link: `ripple apply` writes the file it leads to. Two agents may not lead to one file, whatever their paths.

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

Since 0.7.0. Optional. The hooks that check messages, one table each. A hook checks a message at one gate: `send`, as its sender sends or replies, or `deliver`, before its recipient gets it. Each gate runs its default hooks first, then the file's hooks in file order; a file hook named after a default hook runs at its own place instead. A hook decides once its filters match the message and, when it has a [`rate`](#rate), once the two agents reach it: `accept` lets the message through the rest of that gate, `refuse` refuses the whole send, and `hold` keeps the message from its recipient until the operator [releases](/ripple/learn/handling-messages/#release) or [rejects](/ripple/learn/handling-messages/#reject) it. A refusal or a hold ends its gate. A message passes its send hooks, then its deliver hooks, once for each recipient.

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

Each snippet below is a fragment: it shows one key, and [`off`](#off)'s also shows the name it needs. A whole table also needs [`name`](#name-1), [`on`](#on) and [`decide`](#decide), unless it is an `off` table.

`ripple config check` checks the rules below only in a file that passes the schema: a file with a schema error shows those errors alone. `run`, `timeout_ms`, `on_failure`, and any `on` other than `send` and `deliver`, are unknown keys or values, refused as any other.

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

Required, unless [`off`](#off) is set. The gate the hook checks: `send` or `deliver`.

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

### `decide`

```toml
[[hook]]
decide = "hold"
```

Required, unless [`off`](#off) is set. What the hook decides for a message it matches: `accept`, `refuse` or `hold`. `hold` is for `deliver` hooks only.

### `reason`

```toml
[[hook]]
reason = "A lead checks results first."
```

Why the hook refuses or holds, for the sender and the operator. Required with `decide = "refuse"` or `"hold"`, and refused with `accept`. Control characters and line breaks become spaces, and the reason is cut to 500 UTF-16 code units. A reason with nothing else is refused.

### `rate`

```toml
[[hook]]
rate = { messages = 3, seconds = 600 }
```

The hook decides only once the two agents of the message reach a number of messages in a window: the messages between them, both ways and in any state, with the sends a hook refused, within the last `seconds`. `messages` is a whole number from 1 to 10,000, and `seconds` from 1 to 86,400.

### `tell_sender`

```toml
[[hook]]
tell_sender = true
```

Whether the sender sees the hook's name and reason when it refuses or holds the message. Without it, a `send` hook tells the sender, a `deliver` hook does not, and `loop-guard` does.

### `off`

```toml
[[hook]]
name = "loop-guard"
off = true
```

Turns a default hook off: `off = true` with the default's name and no other key. `off = false` is refused, and so is a name that no default hook has.

## Errors

`ripple config check`, `ripple apply` and `ripple serve --config` [refuse](/ripple/learn/retries/#refusal) a file with errors, with exit `1`, and print each one as `<path>:<line>: <message>`; [`ripple config check`](/ripple/reference/cli/#ripple-config-check) shows the form and how a TOML syntax error is reported. A key that is missing gets the line of the table that lacks it.
