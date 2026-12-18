---
title: Command line
description: Every ripple command, its options, its output and its exit codes.
sidebar:
  order: 1
---

One `ripple` binary is both the daemon and the operator's command line. One command, [`ripple call`](#ripple-call), acts as an agent instead. Results go to stdout, everything else to stderr, except that a `ripple call` refusal writes its JSON to stdout too.

## Printed text

Every text the commands print from a daemon's answer, such as a refusal's message, a name, a hook's reason or a message body, and every text `ripple call` prints from its answer, is printed with each control character (C0, DEL and C1), each bidi control (U+061C, U+200E, U+200F, U+202A to U+202E and U+2066 to U+2069), and U+2028 and U+2029 written as its `\uXXXX` escape. So a line stays one line, and a tab in a body prints as `\u0009`. A line feed still starts a new line. This covers the output of [`ripple watch`](#ripple-watch), [`ripple inspect`](#ripple-inspect-message), [`ripple waiting`](#ripple-waiting), the refusals of each command, and the JSON of [`ripple call`](#ripple-call).

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Done. |
| `1` | [Refused](/ripple/learn/retries/#refusal) or failed. The reason is on stderr. |
| `2` | Usage error. When the parser refuses an option or an argument, stderr names the problem, such as `Unknown option '--bogus'`, then the command's `usage:` line. `serve`, `config check`, `apply` and `skill install` name it too. So does [`call`](#ripple-call). |
| `3` | No daemon could be reached, or one that does not answer in time: [Operator requests](/ripple/reference/limits/#operator-requests). |
| | [`ripple call`](#ripple-call) uses the same four codes, with a refusal's JSON on stdout too. |
| `130`, `143` | SIGINT (`130`), or SIGTERM (`143`) on Linux and macOS, [interrupted `ripple apply`](#ripple-apply): 128 plus the signal's number. On the Windows x64 binary, Ctrl+C is SIGINT too, so it stops `ripple apply` with `130`. A [`ripple call`](#ripple-call) stopped by SIGINT or SIGTERM on Linux and macOS exits so too, as the shell reports it. |

## What may change between releases

Scripts call `ripple` across upgrades, so its commands, flags and exit codes change only by growing:

- A release may add commands, subcommands, optional flags and exit codes.
- Removing or renaming a command or a flag, or changing what a flag or an exit code means, is a breaking change.

The wording and order of `ripple --help` and of a usage line may change, so match on the exit code, never on that text.

The agent tools follow the same rule: [What may change between releases](/ripple/reference/tools/#what-may-change-between-releases).

## Environment

An empty `RIPPLE_DATA_DIR`, `RIPPLE_PORT`, `XDG_DATA_HOME` or `LOCALAPPDATA` counts as unset. `ripple config check`, `ripple skill`, `ripple --version` and `ripple --help` read none of them.

`ripple agent`, `ripple inspect`, `ripple watch` and `ripple apply` connect to `127.0.0.1` directly, ignoring any proxy environment variable (`HTTP_PROXY`, `http_proxy`, `ALL_PROXY`, `all_proxy`). They open a new connection for each request, and print no request, even with `BUN_CONFIG_VERBOSE_FETCH` set. `ripple hold`, `ripple hook` and `ripple waiting` do the same. [`ripple call`](#ripple-call) does the same, and never follows a redirect.

### `RIPPLE_DATA_DIR`

Used by `ripple serve`, `ripple agent`, `ripple inspect`, `ripple apply`, `ripple watch`, `ripple hold`, `ripple hook` and `ripple waiting`. The [daemon](/ripple/learn/agents-and-addresses/#daemon)'s data directory, when [`--data-dir`](#--data-dir) is not given. It wins over the [configuration file](/ripple/reference/configuration-file/#daemon).

### `RIPPLE_PORT`

Used by `ripple serve`, `ripple agent`, `ripple inspect`, `ripple apply`, `ripple watch`, `ripple hold`, `ripple hook` and `ripple waiting`. The daemon's port, when [`--port`](#--port) is not given. It wins over the configuration file. [`ripple call`](#ripple-call) reads it too, and reads no configuration file. Default `7475`. For these commands, a value that is not a number from `1` to `65535` is a usage error, exit `2`. `0` is one too: no client can reach a daemon that took a free port, so only [`--port 0`](#--port) asks for one. The [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp)'s server reads it for its URL too, and so does the [OMP extension](/ripple/guides/wake-agents-in-omp/).

### `RIPPLE_TOKEN`

[`ripple call`](#ripple-call) reads it when [`--token-file`](#--token-file) is not given: it must hold an agent token, and an empty one counts as unset. The [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp)'s server sends it as `Authorization: Bearer`, so a session started with it acts as that [agent](/ripple/learn/agents-and-addresses/#agent). The [OMP extension](/ripple/guides/wake-agents-in-omp/) reads it too, to ask the daemon for news. Set it to the agent's [agent token](/ripple/learn/agents-and-addresses/#agent-token). Unset, the session has no Ripple tools.

### `RIPPLE_HOOK`

Set for the program of each [command hook](/ripple/reference/configuration-file/#run), to the hook's [`name`](/ripple/reference/configuration-file/#name-1).

### `RIPPLE_ON`

Set for the program of each [command hook](/ripple/reference/configuration-file/#run), to the hook's point, as [`on`](/ripple/reference/configuration-file/#on) gives it: `send` or `deliver` at a gate, or the audit point of an [audit hook](/ripple/learn/handling-messages/#audit-hook).

### `XDG_DATA_HOME`

Used by the commands that read `RIPPLE_DATA_DIR`, on Linux and macOS. The default data directory is `$XDG_DATA_HOME/ripple`. A value that is not an absolute path is ignored. Default `~/.local/share`.

### `LOCALAPPDATA`

Used by the commands that read `RIPPLE_DATA_DIR`, on Windows. The default data directory is `%LOCALAPPDATA%\ripple`. Default `AppData\Local` in your home folder.

### `HERDR_SOCKET_PATH`

Used by `ripple serve --wake herdr`. Herdr's socket, for an agent whose session reports no `Ripple-Herdr-Socket` header. Default `~/.config/herdr/herdr.sock`. The daemon connects to a Herdr socket, this one or one a session reports, only when its path is absolute, it is a socket and not a symbolic link, and the daemon's OS user owns it; otherwise it connects to nothing and logs why. See [Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/). [`ripple call`](#ripple-call) sends it too: see [`HERDR_PANE_ID`](#herdr_pane_id-claude_code_messaging_socket).

### `HERDR_PANE_ID`, `CLAUDE_CODE_MESSAGING_SOCKET`

Used by [`ripple call`](#ripple-call), with [`HERDR_SOCKET_PATH`](#herdr_socket_path): it sends each as the header the Ripple plugin's server sends from it (`Ripple-Herdr-Pane`, `Ripple-Claude-Code-Socket`, `Ripple-Herdr-Socket`), empty when unset. A call made with its session's environment keeps the session's Herdr and Claude Code delivery hints. Without `HERDR_PANE_ID` it clears the Herdr hint, and without `CLAUDE_CODE_MESSAGING_SOCKET` the Claude Code one, as an MCP call from the same environment does.

### `RIPPLE_DEBUG`

Used by `ripple serve --wake herdr` and `ripple serve --wake opencode`. Any non-empty value makes the daemon write one line on stderr each time a Herdr wake types nothing, or an OpenCode wake posts nothing, naming the reason. Unset or empty, it writes none. In each Herdr line, `<agent>` is the agent's name and `<pane>` its Herdr pane. In each OpenCode line, `<session>` is the agent's OpenCode session. The failure lines, `herdr wake for <agent> failed: <cause>` and `opencode wake for <agent> failed: <cause>`, are written either way. See [Find out why a wake typed nothing](/ripple/guides/wake-agents-in-herdr/#find-out-why-a-wake-typed-nothing) and [Find out why a wake posted nothing](/ripple/guides/wake-agents-in-opencode/#find-out-why-a-wake-posted-nothing). The lines are:

- `herdr wake for <agent> deferred: pane <pane> is working`: the agent has news, and Ripple waits for Herdr to report the turn over, then types if news remains.
- `herdr wake for <agent> skipped: pane <pane> is blocked`: Ripple never types into a blocked pane.
- `herdr wake for <agent> skipped: pane <pane> is unknown`: Ripple never types into a pane whose state Herdr does not know.
- `herdr wake for <agent> skipped: no unread news`: the agent has no news left to type a pointer for.
- `herdr wake for <agent> dropped: it left Herdr`: the agent's latest request reported no pane, so Ripple stops waiting to type into its pane.
- `opencode wake for <agent> deferred: session <session> is running`: the agent has news, and Ripple waits for the session's turn to end, then posts if news remains.
- `opencode wake for <agent> deferred: session <session> waits on a person`: the session has a pending permission or form. Ripple waits for its turn to end, then posts if news remains.
- `opencode wake for <agent> skipped: no unread news`: the agent has no news left to post a pointer for.
- `opencode wake for <agent> dropped: it left its session`: the agent's latest tool call named another session, or none, so Ripple stops waiting to post into the old one.

An agent whose [`wait`](/ripple/reference/tools/#wait) is running when news arrives gets no line, since Ripple does not try to wake it. Nor does an agent whose session reports no pane, or whose latest tool call named no OpenCode session.

### `PI_CODING_AGENT_DIR`

Used by [`ripple wake install omp`](#ripple-wake-install-omp) when [`--dir`](#--dir) is not given: the OMP agent folder it writes `extensions/ripple.ts` into, when set and not empty. Unset or empty, its folder rule applies, as that entry says.

### `PI_CONFIG_DIR`

Used by [`ripple wake install omp`](#ripple-wake-install-omp), when [`PI_CODING_AGENT_DIR`](#pi_coding_agent_dir) is unset or empty: it takes the place of `.omp` in that folder rule.

## Flags

Each flag has one entry, whichever commands take it. Each command's section below says what it does with the flags it takes.

### `--body-file`

A file whose text becomes the `body` argument of [`ripple call`](#ripple-call), verbatim: `--body-file <path>`. Only `ripple call` takes it. A file it cannot read exits `2` with `Cannot read <path>: <error>`.

### `--body-stdin`

Reads the `body` argument of [`ripple call`](#ripple-call) from stdin, verbatim, a final newline included. Only `ripple call` takes it.

### `--config`

Names a [configuration file](/ripple/learn/configuration-as-code/#configuration-file). [`ripple serve`](#ripple-serve), [`ripple config check`](#ripple-config-check) and [`ripple apply`](#ripple-apply) take it, and each section below says what it reads from the file.

[`ripple agent`](#ripple-agent-add), [`ripple hold`](#ripple-hold-list), [`ripple hook`](#ripple-hook-list), [`ripple inspect`](#ripple-inspect-inbox) and [`ripple waiting`](#ripple-waiting) take it too, as `--config <path>` or `--config=<path>`, anywhere among their arguments. [`ripple watch`](#ripple-watch) does not. They reach the daemon at the port and data directory of the file's [`[daemon]`](/ripple/reference/configuration-file/#daemon) table, after [`RIPPLE_PORT`](#ripple_port) and [`RIPPLE_DATA_DIR`](#ripple_data_dir), as [`ripple apply`](#ripple-apply) does. Without `--config`, they read no file. A file that is missing or has errors stops them with exit `1`, as [`ripple config check`](#ripple-config-check) reports it. They do not check that a hook's [`run`](/ripple/reference/configuration-file/#run) names a program, so they still reach a daemon whose hook cannot start. A `--config` with no path, or an empty one, exits `2` with `Option '--config <path>' argument missing` and its usage line on stderr. Given twice, the last path wins.

### `--data-dir`

The path of the daemon's data directory, where the store `ripple.db` and the [operator token](/ripple/learn/agents-and-addresses/#operator-token) are kept. Only [`ripple serve`](#ripple-serve) takes it. It wins over [`RIPPLE_DATA_DIR`](#ripple_data_dir) and the configuration file.

### `--dir`

A folder for [`ripple skill install`](#ripple-skill-install) to write the skill into. [`ripple wake install omp`](#ripple-wake-install-omp) takes it too, to write the OMP extension into, as its section below says. Repeat it for each folder. Only those two commands take it.

### `--dry-run`

Prints the plan of [`ripple apply`](#ripple-apply) and changes nothing, as its section below says. Only `ripple apply` takes it.

### `--from`

Keeps only the messages the named agent sent. A name no agent has finds nothing, and a name no agent can have is refused: see [Refusals](#refusals). Only [`ripple inspect search`](#ripple-inspect-search) takes it.

### `--kind`

Keeps only the messages of one kind, such as `question`. Only [`ripple inspect search`](#ripple-inspect-search) takes it, and its section below says what it refuses.

### `--port`

The port the daemon listens on. A flag wins over [`RIPPLE_PORT`](#ripple_port) and the configuration file, and without any of them the port is `7475`. Only [`ripple serve`](#ripple-serve) takes it, and its section below says what port `0` does.

### `--prune`

Removes the agents that [drift](/ripple/learn/configuration-as-code/#drift) reports, as the steps of [`ripple apply`](#ripple-apply) say. Only [`ripple apply`](#ripple-apply) takes it.

### `--rotate`

Gives the named agent a new token and writes it to its harness configuration: `--rotate <name>`. Repeat it for each agent. The old token stops working at once. Only [`ripple apply`](#ripple-apply) takes it.

### `--text`

Keeps only the messages whose body contains every word, ignoring case. Only [`ripple inspect search`](#ripple-inspect-search) takes it, and its section below says how to give a word that starts with a dash.

### `--token-file`

A file that holds the [agent token](/ripple/learn/agents-and-addresses/#agent-token) [`ripple call`](#ripple-call) acts with: `--token-file <path>`. It wins over [`RIPPLE_TOKEN`](#ripple_token). The file holds the token and at most one newline, and on Linux and macOS a file that grants any permission to its group or to others is refused: `chmod 600` makes it pass. Only `ripple call` takes it.

### `--wake`

Takes `herdr`, `claude-code`, `opencode` or `in-session`: a way the daemon wakes an idle agent, or, for `in-session`, the news requests of a wake path inside its session. It repeats, and the order of the flags is the order of precedence, as [`ripple serve`](#ripple-serve) says. Only [`ripple serve`](#ripple-serve) takes it, and its section below says what another value gets. See [Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/), [Wake agents in Claude Code](/ripple/guides/wake-agents-in-claude-code/), [Wake agents in OpenCode](/ripple/guides/wake-agents-in-opencode/) and [News request](/ripple/learn/waiting-and-waking/#news-request).

## Refusals

A [refusal](/ripple/learn/retries/#refusal) is one line on stderr, with exit `1`, except [`ripple apply`](#ripple-apply)'s, which prints one line for each reason. A command that names an agent no one registered gets `No agent is named "<name>". ripple agent list shows the agents.` `ripple inspect search` checks its options first, so with none it gets the message listed below instead.

Before each request, `ripple agent`, `ripple inspect`, `ripple watch` and `ripple apply` read [`operator.token`](#ripple-serve) and check the port it names. `ripple hold`, `ripple hook` and `ripple waiting` do too. They send nothing unless it is the port they are about to reach: `RIPPLE_PORT`, else for `ripple apply` the [`[daemon]`](/ripple/reference/configuration-file/#daemon) port of its file, else `7475`. `ripple agent`, `ripple hold`, `ripple hook`, `ripple inspect` and `ripple waiting` take their port from the file too when given [`--config`](#--config). Otherwise they refuse, where `<data dir>` is the data directory, `<recorded>` the port the file names and `<port>` the one they would reach:

- the file names another port: `The Ripple daemon on <data dir> started on port <recorded>, not <port>: nothing was sent. Set RIPPLE_PORT=<recorded>, or restart the daemon on port <port>.`
- the file names no port, as a daemon of an earlier release writes it: `The Ripple daemon on <data dir> did not record its port: nothing was sent. Restart the daemon with this binary: stop ripple serve, then start it again.`

A `ripple` of an earlier release cannot use the file of a daemon of this release, and says `Cannot reach the Ripple daemon at http://127.0.0.1:<port>. Start it with ripple serve.` with exit `3`. Run the operator commands with the binary that runs the daemon.

The other operator commands' refusals, each one line on stderr with exit `1` unless noted. `<version>` is this binary's version, `<daemon version>` the daemon's, `<url>` is `http://127.0.0.1:<port>`, `<status>` the HTTP status, `<path>` the operator token file and `<error>` the error the system gives:
- the daemon runs another version: `This ripple is <version>, but the daemon at <url> runs <daemon version>. Restart the daemon with this binary: stop ripple serve, then start it again.` The daemon refuses the request before it acts.
- the daemon refuses the operator token: `The Ripple daemon at <url> refused the operator token from <data dir>. It runs on another data directory: set RIPPLE_DATA_DIR and RIPPLE_PORT to match it.`
- the daemon answers without a Ripple body: `The Ripple daemon at <url> answered HTTP <status> without a Ripple body.`
- the operator token file cannot be read: `Cannot read <path>: <error>`
- no daemon runs on the data directory, exit `3`: `No Ripple daemon is running on <data dir>. Start it with ripple serve, or set RIPPLE_DATA_DIR to its data directory.`
- the daemon cannot be reached, exit `3`: `Cannot reach the Ripple daemon at <url>. Start it with ripple serve.`
- the daemon does not answer, exit `3`: `The Ripple daemon at <url> did not answer within 10 s. Restart ripple serve.` See [Operator requests](/ripple/reference/limits/#operator-requests). `ripple hold release` waits 60 s, and its message says `within 60 s`.

[`ripple call`](#ripple-call) has refusals of its own, listed in its section.

The daemon refuses the arguments of the operator commands with its own messages. The CLI prints each one as the daemon words it, on stderr, with exit `1`:
- `ripple agent add`: `The name "<name>" is taken. Names are never reissued, even after removal: choose another.`; `"<name>" is not a valid agent name: use 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".`; and `"<name>" is a reserved name.`, for a reserved name such as `ripple`.
- `ripple agent rotate`: `<name> was removed, so it cannot get a new token. Register a new name with ripple agent add.`
- `ripple agent contacts set`: `contacts names <agent> itself: an agent is always within its own reach.` when the agent is among its own names, and `contacts names <name> twice.` for a name given twice.
- `ripple inspect message` and `ripple inspect conversation`: `id must be a message id: msg_ and 20 characters of 0-9 and a-z, without i, l, o and u.` for an id of another form, and `No message has the id <id>.` for a well-formed id that no message has.
- `ripple hold release` and `ripple hold reject`: `<id> is not held. ripple hold list shows the held messages.` for a message that is not held, `No message has the id <id>.` for a well-formed id that no message has, and `id must be a message id: msg_ and 20 characters of 0-9 and a-z, without i, l, o and u.` for an id of another form.
- `ripple inspect search`: `Give text, from or kind: search needs at least one.` when it gets no option; `No agent is named "<from>".` for a `--from` no agent can have; `text must hold at least one character that is not whitespace.` for a blank `--text`; `text has <n> UTF-16 code units, more than the limit of 200.` for a longer one; and `kind must be note, question, answer or result.` for any other `--kind`. The `text` message counts UTF-16 code units, not characters.

## `ripple serve`

```sh
ripple serve [--config <path>] [--port <n>] [--data-dir <path>] [--wake herdr|claude-code|opencode|in-session]...
```

Runs the [daemon](/ripple/learn/agents-and-addresses/#daemon) in the foreground until it gets SIGINT or SIGTERM, or SIGHUP when its stdout is a terminal. Port `0` takes a free port. Once it is ready, it prints the line below on stderr, where `<version>` is this binary's version, as [`ripple --version`](#ripple---version) prints it:

```text
ripple <version> serving http://127.0.0.1:7475/mcp with data in /home/ada/.local/share/ripple
```

Two lines come before it, naming the [hooks](/ripple/reference/configuration-file/#hook) of each gate in the order they run: `Send hooks: <name>, <name>.` or `No send hooks.`, then `Deliver hooks: <name>, <name>.` or `No deliver hooks.`. A third line, `Audit hooks: <name>, <name>.`, follows them when the file declares audit hooks, in file order, and is absent otherwise. Without `--config`, the daemon runs the default hook `loop-guard` alone:

```text
No send hooks.
Deliver hooks: loop-guard.
```

With `--config`, it runs the file's [`[[hook]]`](/ripple/reference/configuration-file/#hook) tables. Its command hooks run in the folder that holds the file. A file whose hooks break a rule stops it with exit `1` before it listens, with the errors [`ripple config check`](#ripple-config-check) prints.

- It listens on `127.0.0.1` only.
- It creates the data directory with mode `700`. On Linux and macOS it refuses to start, with exit `1`, when the directory is open to other users.
- It holds the store `ripple.db` exclusively, so a second daemon on the same data directory exits `1`.
- It migrates the store to this release's schema version before it listens. A store that a newer release migrated stops it with exit `1`: `Cannot open the store <path>: The store version <n> is newer than this binary supports (<m>); use a newer ripple.` Here `<n>` is the store's version and `<m>` the highest version this binary supports. [Upgrade Ripple](/ripple/guides/upgrade-ripple/) says how to go back.
- While it runs, `operator.token` in the data directory, the [operator token](/ripple/learn/agents-and-addresses/#operator-token), lets operator commands reach it. The file also names the port the daemon listens on, the free port it took when started with `--port 0`. Operator commands [send nothing to another port](#refusals). The file is deleted when the daemon stops.
- With `--wake herdr`, it [wakes](/ripple/learn/waiting-and-waking/#wake) an idle agent that runs in a Herdr pane by typing a pointer to its news into the pane. See [Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/). With [`RIPPLE_DEBUG`](#ripple_debug) set, it also writes why a wake typed nothing.
- With `--wake claude-code`, it wakes an idle agent that runs in Claude Code by posting a pointer to its news to the session's inbox socket. See [Wake agents in Claude Code](/ripple/guides/wake-agents-in-claude-code/).
- With `--wake opencode`, it wakes an idle agent whose session runs on OpenCode's shared background service, by queuing a pointer to its news in that session as a user message. It needs OpenCode 2.x (checked on 2.5.1), and a session on the shared service, as [Connect a harness](/ripple/guides/connect-a-harness/#opencode) says. See [Wake agents in OpenCode](/ripple/guides/wake-agents-in-opencode/). With [`RIPPLE_DEBUG`](#ripple_debug) set, it also writes why a wake posted nothing.
- With `--wake in-session`, it binds the wake path inside a session, such as a Claude Code hook or an OMP extension, that holds a [news request](/ripple/learn/waiting-and-waking/#news-request) through the [`news`](/ripple/reference/tools/#news) tool. The daemon answers each request once its agent has news, and types or posts nothing. A count it cannot read is logged as `in-session wake for <agent> failed: <cause>`, where `<agent>` is the agent's name and `<cause>` says what went wrong, and the request stays held. [`ripple apply`](#ripple-apply) adds nothing to any harness configuration for it.
- Any other `--wake` value is a usage error, exit `2`, printed with the usage line: `--wake must be "herdr", "claude-code", "opencode" or "in-session".` A value given twice is one too: `--wake must not repeat "opencode".`
- `--wake` repeats: `--wake herdr --wake claude-code` wakes through both, and for each news it wakes the agent through the first of them, in flag order, that reaches it, and through no other. [Wake](/ripple/learn/waiting-and-waking/#wake) says what reaching means. A `--wake` given replaces the whole list of the configuration file, and with none, the file's list applies.
- With `--config <path>`, it takes its port, data directory and waking from the [`[daemon]`](/ripple/reference/configuration-file/#daemon) table of that configuration file. A flag, then an environment variable, still wins over the file. Its `wake` may list several ways of waking: see [`wake`](/ripple/reference/configuration-file/#wake). A file with errors stops it with exit `1`, as [`ripple config check`](#ripple-config-check) reports them. Without `--config`, it reads no file.
- It writes one line on stderr for each request it refuses for its `Host`, its `Origin`, its path or its token, `ripple: refused <status> <path> <code>`, such as `ripple: refused 401 /mcp token_invalid`, and never the token or the body. A tool's own refusals write nothing. A request to `/mcp` that fails on its side writes `ripple: a request failed:` and the error. See [Refusals of every call](/ripple/reference/tools/#refusals-of-every-call).
- A request the MCP endpoint cannot serve, such as a 2025-era request whose content type is not `application/json`, writes the fixed line `ripple: the MCP endpoint could not serve a request.`, with nothing of the request in it. A body that is not JSON is answered `400` and writes nothing. Every other line the daemon writes on stderr has the escapes of [Printed text](#printed-text), and is cut at 2,000 characters, the cut ending with ` [cut]`, except a hook's own lines and the reason a hook could not start, which are written with their control and format characters made spaces and cut at 500 characters, as the hook log below says. The log can hold what deliver and audit hooks print, so keep it private.
- When at least 90% of its open-file limit is open, it writes one line on stderr, at most once a minute, for as long as that stays so: `ripple: 59 of 64 file descriptors are open; at the limit every new connection is refused. Raise the open-file limit of the daemon (ulimit -n, LimitNOFILE).` The limit is the soft limit it runs under, which it raises to the hard limit when it starts. See [Open files](/ripple/reference/limits/#open-files).
- On SIGINT or SIGTERM, or SIGHUP when its stdout is a terminal, it stops taking requests, ends every agent's [`wait`](/ripple/reference/tools/#wait) with the no-news result, lets the running requests finish, and exits `0`. With Herdr waking, it also closes every connection to Herdr, so an agent's `working` pane does not hold the stop. With Claude Code waking, it also ends every post to a session's inbox at once, and logs nothing about them. With OpenCode waking, it also ends every call to OpenCode's service and its event stream at once, and logs nothing for them. With `in-session` waking, it also ends every open [news request](/ripple/learn/waiting-and-waking/#news-request) with no count, before the store closes. It also exits `0` with 5,000 waits held: see [Limits](/ripple/reference/limits/#stopping-with-thousands-of-waits-held). Closing the terminal it runs in sends SIGHUP and stops it this way; run detached, under `nohup`, a service manager or with stdout redirected, it keeps the SIGHUP handling it was started with, so `nohup ripple serve &` survives a closed terminal. A second stop signal during a stop that hangs ends the daemon at once, by that signal's default action, so it does not exit `0`.

With hooks, `ripple serve` writes these lines on stderr, where `<hook>` is the hook's name:

```text
hook <hook> held <id> from <from> to <to>: <reason>
hook <hook> refused <id> from <from> to <to>: <reason>
hook <hook> failed on the <point> event of <id>: <cause>
hook <hook> dropped the <point> event of <id>: 1000 events wait for it already
hook <hook> dropped <n> waiting events: the daemon is stopping
hook <hook> dropped the <point> event of <id>: the daemon is stopping
```

`<id>` is the message's id, `<from>` and `<to>` are its agents, and `<reason>` is the reason of the hook that held or refused it. A `held` line is written for every hold, and a `refused` line for every send a hook refused, even when no audit hook runs. `<point>` is the audit point of the event, and `<cause>` is one of `exited with status <n>`, `was stopped by <signal>`, `timed out after <n> ms`, `printed more than 128 KiB` or `could not start`, where `<n>` is a number and `<signal>` a signal's name, such as `SIGKILL`. A failed run and a full queue change nothing else, and nothing is retried: the `failed` line says that a run failed, and the `dropped` line that an event did not run. At the stop, each audit hook that still has events waiting gets one `dropped` line for them, no audit hook starts another run, and an event published while the stop finishes gets one `dropped` line for each audit hook it matched.

A command hook at a gate that fails writes `hook <hook> failed (on_failure = <on_failure>): <cause>`, where `<on_failure>` is `closed` or `open`.

Every command hook, at a gate or an audit point, can also write these lines as its program runs:

```text
hook <hook> could not start: <why>
hook <hook> did not start: the daemon is stopping
hook <hook> timed out after <n> ms
hook <hook> printed more than 128 KiB, so it was stopped
hook <hook> did not end within <n> ms of SIGTERM, so it was killed with SIGKILL
hook <hook> was stopped by <signal>
```

`<why>` is the system's reason the program could not start, cut and with its control characters made spaces. A program that passes its timeout or the cap gets `SIGTERM`, then `SIGKILL` once the grace of 1000 ms has passed. `was stopped by` names a signal that Ripple did not send. A deliver hook and an audit hook write each non-empty line they print on stderr as `hook <hook>: <line>`, where `<line>` is that line, cut and with its control characters made spaces. A send hook writes only its size, as `hook <hook> wrote <n> bytes to stderr`. A run that passes its timeout while it waits for one of the 32 running slots writes `hook <hook> timed out after <n> ms waiting for one of 32 slots` in place of `hook <hook> timed out after <n> ms`: see [Command hooks at once](/ripple/reference/limits/#command-hooks-at-once).

## `ripple agent add`

```sh
ripple agent add <name>
```

Registers an [agent](/ripple/learn/agents-and-addresses/#agent) and prints its [agent token](/ripple/learn/agents-and-addresses/#agent-token) on stdout, once. Ripple keeps only a hash of it, so save it now:

```sh
(umask 077; ripple agent add builder-1 > builder-1.token)
```

Put the token in that agent's MCP configuration as the header `Authorization: Bearer <agent token>`, where `<agent token>` is the token this command printed. The token the daemon answers with must have the agent-token form, `rpl_` and 43 base64url characters. An answer of another form fails as [an answer that is not Ripple's](#refusals) does, with exit `1` and nothing on stdout. The daemon may then have registered the name with a token that was never printed: `ripple agent rotate <name>` gives it a new one. A name is 1 to 32 lowercase letters, digits and `-`, starting with a letter and not ending with `-`. A name is never reissued, even after its agent is removed. See [Agent name and Address](/ripple/learn/agents-and-addresses/#agent-name-and-address).

## `ripple agent rotate`

```sh
ripple agent rotate <name>
```

Prints a new [agent token](/ripple/learn/agents-and-addresses/#agent-token) for the agent on stdout, once, as `agent add` does. The old token stops working at once, and a [`wait`](/ripple/reference/tools/#wait) the agent is running with it ends with `token_invalid`. So does a call to [`send`](/ripple/reference/tools/#send), [`reply`](/ripple/reference/tools/#reply), [`read`](/ripple/reference/tools/#read), [`acknowledge`](/ripple/reference/tools/#acknowledge) or [`withdraw`](/ripple/reference/tools/#withdraw) that has not finished. Put the new token in the agent's MCP configuration and reconnect its harness. The token the daemon answers with must have the agent-token form, as [`agent add`](#ripple-agent-add) requires: an answer of another form fails with exit `1` and nothing on stdout, and the old token may already have stopped working. The rotation also makes the daemon forget the agent on every wake path: nothing is typed or posted for it until a request with the new token records a hint again, as [Wake](/ripple/learn/waiting-and-waking/#wake) says. A removed agent cannot get a new token, and the command exits `1`.

## `ripple agent remove`

```sh
ripple agent remove <name>
```

Revokes the agent's token at once, and a [`wait`](/ripple/reference/tools/#wait) the agent is running ends with `token_invalid`. So does a call to [`send`](/ripple/reference/tools/#send), [`reply`](/ripple/reference/tools/#reply), [`read`](/ripple/reference/tools/#read), [`acknowledge`](/ripple/reference/tools/#acknowledge) or [`withdraw`](/ripple/reference/tools/#withdraw) that has not finished. The agent stays listed as `removed`, its messages are kept, and its name is never given to another agent. The same change [rejects](/ripple/learn/handling-messages/#reject) every [held message](/ripple/learn/handling-messages/#held-message) for the agent, and the sender of each learns of the rejection from its next `wait`. In the same change, every pending question the agent asked or was asked becomes [abandoned](/ripple/learn/questions/#abandoned-question), naming the agent removed, so an answer to it is refused. The other agent of each such question learns of it from its next `wait`. The removal also makes the daemon forget the agent on every wake path, as [Wake](/ripple/learn/waiting-and-waking/#wake) says. It prints what it did:

```text
Removed builder-1 and abandoned 2 pending questions.
Removed builder-1 and rejected 1 held message.
Removed builder-1, abandoned 2 pending questions and rejected 1 held message.
```

The second and third lines name the held messages it rejected. It prints `Removed builder-1.` when no question was pending and no message was held. Removing an agent that is already removed changes nothing and prints `builder-1 was already removed.`

## `ripple agent list`

```sh
ripple agent list
```

Lists every agent in name order with its status, `active` or `removed`, and its [presence](/ripple/learn/agents-and-addresses/#presence):

```text
NAME         STATUS   LAST SEEN                 WAITING
builder-1    active   2026-12-11T09:41:30.120Z  yes
builder-2    active   never                     no
coordinator  removed  2026-12-10T17:05:44.902Z  no
```

`LAST SEEN` is when a request made as that agent last reached the daemon, to within a minute, or `never`. `WAITING` is `yes` while a `wait` of that agent is open.

Before any agent is registered, it prints nothing on stdout and says so on stderr.

## `ripple agent contacts set`

```sh
ripple agent contacts set <agent> <name>...
```

Replaces the [contacts](/ripple/learn/agents-and-addresses/#contact) of `<agent>` with the agents named, all at once: a refused name changes nothing. Contacts are mutual, so each `<name>` gets `<agent>` as a contact, and every other pair `<agent>` was in is dropped. The agent and each `<name>` become [scoped](/ripple/learn/agents-and-addresses/#scoped-agent), and a dropped contact stays scoped. A removed agent may be named. It prints the agent's contacts, one per line in name order:

```sh
ripple agent contacts set coordinator builder-1 builder-2
```

```text
builder-1
builder-2
```

Running the same command again changes nothing and prints the same. A name no agent has, the agent among its own names, or a name given twice is [refused](#refusals), and nothing changes. It needs at least one `<name>`: without one, it prints its usage and exits `2`, so an empty list from a script never clears an agent. To clear one, run [`ripple agent contacts clear`](#ripple-agent-contacts-clear).

## `ripple agent contacts clear`

```sh
ripple agent contacts clear <agent>
```

Clears the [contacts](/ripple/learn/agents-and-addresses/#contact) of `<agent>`: it drops every pair the agent was in, and the agent is no longer [scoped](/ripple/learn/agents-and-addresses/#scoped-agent). Its former contacts stay scoped. It prints, on stderr, `<agent> is not scoped: it sees and sends to every agent that is not scoped.`

## `ripple agent contacts show`

```sh
ripple agent contacts show <agent>
```

Prints the [contacts](/ripple/learn/agents-and-addresses/#contact) of `<agent>`, as [`ripple agent contacts set`](#ripple-agent-contacts-set) prints them. With none, it prints nothing on stdout, and on stderr `<agent> is scoped and has no contacts left: it sees and sends to no other agent until you set or clear its contacts.` for a scoped agent, or `<agent> is not scoped: it sees and sends to every agent that is not scoped.` for another. Changes nothing.

## `ripple hold list`

```sh
ripple hold list
```

Lists the [held messages](/ripple/learn/handling-messages/#held-message), oldest first, with the hook that holds each one and its reason. It changes nothing, and it shows every page:

```text
ID                        SENT AT                   FROM       TO           KIND  HOOK        REASON
msg_4c6e8g0h2k4m6p8q0r2s  2026-12-11T10:20:05.410Z  builder-1  coordinator  note  loop-guard  These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.
```

With no message held, it prints nothing on stdout and says `No messages are held.` on stderr.

## `ripple hold release`

```sh
ripple hold release <id>
```

[Releases](/ripple/learn/handling-messages/#release) a [held message](/ripple/learn/handling-messages/#held-message) to its recipient, where `<id>` is its message id, as [`ripple hold list`](#ripple-hold-list) shows it. Ripple first runs the deliver hooks that the message has not met, which may take up to 45 s in all ([the budget of `timeout_ms`](/ripple/reference/configuration-file/#timeout_ms)), so the command waits up to 60 s for the daemon. Then:

- when they all pass, the recipient has the message as [news](/ripple/learn/waiting-and-waking/#news), and the command prints `Released <id>.`;
- when one holds it again, it stays held, and the command prints `<id> is held again by <hook>: <reason>`;
- when one refuses it, it is [rejected](/ripple/learn/handling-messages/#reject), and the command prints `<id> was rejected by <hook>: <reason>`;
- For a message that starts a conversation, when the sender no longer reaches the recipient, for example because their [contacts](/ripple/learn/agents-and-addresses/#contact) changed while the message was held, the release is refused, whatever the remaining hooks decided, with the code that [`send`](/ripple/reference/tools/#send) gives for the pair. The message stays held, the command exits `1`, and it writes `<sender> can no longer send to "<recipient>": the message stays held. Reject it with ripple hold reject.` on stderr. [`ripple hold reject`](#ripple-hold-reject) still rejects the message.
- A held reply or answer is judged by its conversation, as [`reply`](/ripple/reference/tools/#reply) is: its release is never refused because the pair's contacts changed.

```sh
ripple hold release msg_4c6e8g0h2k4m6p8q0r2s
```

```text
Released msg_4c6e8g0h2k4m6p8q0r2s.
```

## `ripple hold reject`

```sh
ripple hold reject <id>
```

[Rejects](/ripple/learn/handling-messages/#reject) a [held message](/ripple/learn/handling-messages/#held-message), where `<id>` is its message id: it never reaches its recipient, who never sees it. The sender learns of the rejection as news, and a rejected question is [abandoned](/ripple/learn/questions/#abandoned-question) instead. The command prints `Rejected <id>.`:

```sh
ripple hold reject msg_4c6e8g0h2k4m6p8q0r2s
```

```text
Rejected msg_4c6e8g0h2k4m6p8q0r2s.
```

## `ripple hook list`

```sh
ripple hook list
```

Lists the [hooks](/ripple/reference/configuration-file/#hook) the daemon runs, as [Hook](/ripple/learn/checking-messages/#hook) defines them: the send hooks, then the deliver hooks, each in the order they run. The audit hooks come last, in file order. `FROM`, `TO` and `KIND` show `*` when the hook checks every sender, recipient or kind. `ACTION` is `accept`, `refuse` or `hold`, followed by ` at <messages> in <seconds>s` when the hook has a [`rate`](/ripple/reference/configuration-file/#rate). A command hook's `ACTION` is `run`, then the path of its program and its arguments, then its timeout in brackets, with its [`on_failure`](/ripple/reference/configuration-file/#on_failure) after it at a gate: `run /home/ada/hooks/review --strict (5000 ms, closed)`. An audit hook has no `on_failure`, as in `run /home/ada/hooks/ledger (2000 ms)`. `TELL SENDER` is `yes` when the sender sees the hook's name and reason, as [`tell_sender`](/ripple/reference/configuration-file/#tell_sender) says. An audit hook shows `no`. `DEFAULT` is `yes` for a default hook, and `no` for a file's hook, one that replaces a default included. `REASON` is the hook's [`reason`](/ripple/reference/configuration-file/#reason), empty for `accept` and for a command hook. It changes nothing:

```text
NAME        ON       FROM       TO          KIND    ACTION                                TELL SENDER  DEFAULT  REASON
outside     send     *          external-*  *       refuse                                yes          no       No messages leave the team.
loop-guard  deliver  *          *           *       hold at 60 in 600s                    yes          yes      These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.
review      deliver  builder-*  *           result  hold                                  no           no       A lead checks results first.
ledger      sent     *          *           *       run /home/ada/hooks/ledger (2000 ms)  no           no
```

With no hook loaded, as when the file turns `loop-guard` off and declares no other, it prints nothing on stdout and says `No hooks are loaded.` on stderr. Any other argument exits `2` with `usage: ripple hook list`.

## `ripple waiting`

```sh
ripple waiting [--json]
```

Lists what waits on someone, across every agent, oldest first: each [held message](/ripple/learn/handling-messages/#held-message) and each [pending question](/ripple/learn/questions/#pending-question). A held question is listed once, as held. `AGE` is the time since the message was sent, in its largest whole unit: `42s`, `5m`, `3h` or `2d`. It changes nothing, and it shows every page:

```text
AGE  WAITS FOR  ID                        FROM         TO           KIND      HOOK              REASON
0s   release    msg_zzs4dkee35hsbxkdwpmy  coordinator  builder-1    note      hold-coordinator  Check the coordinator's messages first.
0s   release    msg_e21dmg9mstwkhjzvg306  coordinator  builder-1    question  hold-coordinator  Check the coordinator's messages first.
0s   answer     msg_bnb8x7y3623p1det7zyt  builder-1    coordinator  question
```

`WAITS FOR` is `release` for a held message: the operator [releases](#ripple-hold-release) it or [rejects](#ripple-hold-reject) it. It is `answer` for a pending question, which waits for its recipient's answer. `HOOK` and `REASON` name the hook that holds a message and why, and stay empty for a question.

With `--json`, it prints the same list as one line of JSON, for scripts:

```json
{"waiting":[{"id":"msg_zzs4dkee35hsbxkdwpmy","waits_for":"release","kind":"note","from":"coordinator","to":"builder-1","conversation":"msg_zzs4dkee35hsbxkdwpmy","sent_at":"2026-12-18T18:07:46.707Z","age_seconds":0,"hook":"hold-coordinator","reason":"Check the coordinator's messages first."},{"id":"msg_e21dmg9mstwkhjzvg306","waits_for":"release","kind":"question","from":"coordinator","to":"builder-1","conversation":"msg_e21dmg9mstwkhjzvg306","sent_at":"2026-12-18T18:07:46.796Z","age_seconds":0,"hook":"hold-coordinator","reason":"Check the coordinator's messages first."},{"id":"msg_bnb8x7y3623p1det7zyt","waits_for":"answer","kind":"question","from":"builder-1","to":"coordinator","conversation":"msg_bnb8x7y3623p1det7zyt","sent_at":"2026-12-18T18:07:46.883Z","age_seconds":0}]}
```

Each entry has `id`, `waits_for` (`release` or `answer`), `kind`, `from`, `to`, `conversation`, `sent_at` and `age_seconds`. `hook` and `reason` are there only for `release`. With nothing waiting, `--json` prints `{"waiting":[]}`.

With nothing waiting, the table prints nothing on stdout and says `Nothing is waiting.` on stderr. It takes [`--config`](#--config) too. Its refusals are those listed under [Refusals](#refusals), and any other argument exits `2` with `usage: ripple waiting [--json]`. It is an operator command: no [agent tool](/ripple/reference/tools/) lists what waits.

## `ripple inspect inbox`

```sh
ripple inspect inbox <agent>
```

Lists an agent's [open messages](/ripple/learn/handling-messages/#open-message), oldest first, without their content, as the agent's [`inbox`](/ripple/reference/tools/#inbox) tool does. It changes nothing, and it shows every page:

```text
ID                        SENT AT                   FROM         KIND      STATE   CONVERSATION              QUESTION
msg_3h8j2k5m7n9p1q4r6s8t  2026-12-11T09:30:12.345Z  coordinator  note      unread  msg_3h8j2k5m7n9p1q4r6s8t
msg_7k2m9x4q8r1t5v3w6y0z  2026-12-11T09:31:02.118Z  coordinator  question  unread  msg_7k2m9x4q8r1t5v3w6y0z  pending
```

`QUESTION` is `pending`, `answered by <id>` or `abandoned` for a question, and empty for any other kind. An agent with no open messages prints nothing on stdout and says so on stderr. A removed agent's inbox can still be inspected.

## `ripple inspect search`

```sh
ripple inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]
```

[Searches](/ripple/learn/handling-messages/#search) an agent's messages: it lists those it sent or received that match, newest first and without their content, as the agent's [`search`](/ripple/reference/tools/#search) tool does. Give at least one option: `--text` holds the words the body must contain, ignoring case, `--from` the sender and `--kind` the kind. It changes nothing, and it shows every page:

```text
ID                        SENT AT                   FROM         TO           KIND      STATE         CONVERSATION              QUESTION
msg_7k2m9x4q8r1t5v3w6y0z  2026-12-11T09:31:02.118Z  builder-1    coordinator  question  acknowledged  msg_3h8j2k5m7n9p1q4r6s8t  answered by msg_9a1b2c3d4e5f6g7h8j9k
msg_3h8j2k5m7n9p1q4r6s8t  2026-12-11T09:30:12.345Z  coordinator  builder-1    note      acknowledged  msg_3h8j2k5m7n9p1q4r6s8t
```

`QUESTION` reads as in [`inspect inbox`](#ripple-inspect-inbox). When nothing matches, it prints nothing on stdout and says so on stderr: `No messages of <agent> match.` The daemon judges the values: a bad `--kind`, or no option at all, is refused with its message and exit 1. Words that start with a dash go after an `=`, as in `--text=-1`.

## `ripple inspect message`

```sh
ripple inspect message <id>
```

Shows one [message](/ripple/learn/messages-and-kinds/#message) with its content and states. It changes nothing: inspecting an unread message leaves it unread, since only its recipient [reads](/ripple/learn/handling-messages/#read) it. It prints one line for each field that has a value, a blank line, then the body as stored. Each non-empty line of the body is indented by four spaces, as [`ripple watch`](#ripple-watch) indents its bodies, and its characters print as [Printed text](#printed-text) says:

```text
id               msg_3h8j2k5m7n9p1q4r6s8t
kind             question
from             coordinator
to               builder-1
conversation     msg_3h8j2k5m7n9p1q4r6s8t
sent at          2026-12-11T09:30:12.345Z
state            read
read at          2026-12-11T09:31:00.000Z
question         pending
idempotency key  q-1

    Which parser?
```

The fields are `id`, `kind`, `from`, `to`, `conversation`, `reply to`, `sent at`, `state`, `read at`, `acknowledged at`, `question` and `idempotency key`. `hook` and `reason` come after `state` when the message was ever held, and name the hook and reason of its last hold, and `trust` comes after them when a hook set the trust mark. When a deliver hook rewrote the body, the page ends with the sender's copy: a blank line, `The sender's copy:` unindented, and that body, indented the same way. `state` is `held` or `rejected` while a hook holds the message or after the operator rejected it, and the recipient's state otherwise: see [Held and rejected messages](/ripple/reference/tools/#held-and-rejected-messages). `question` reads as in [`inspect inbox`](#ripple-inspect-inbox). An id no message has gets `No message has the id <id>.`

## `ripple inspect conversation`

```sh
ripple inspect conversation <id>
```

Prints every message of the [conversation](/ripple/learn/conversations-and-replies/#conversation) that the message `<id>` belongs to, oldest first, with its content. `<id>` can be any message of the conversation, a reply included. It changes nothing: every message keeps its state. Each message is one entry: a header line, the body with each non-empty line indented by four spaces, then a blank line. Its bodies print as [Printed text](#printed-text) says.

```text
2026-12-11T09:30:12.345Z  msg_3h8j2k5m7n9p1q4r6s8t  note  coordinator -> builder-1  conversation msg_3h8j2k5m7n9p1q4r6s8t
    Build the parser in src/parser.ts.

2026-12-11T09:31:40.120Z  msg_7k2m9x4q8r1t5v3w6y0z  question  builder-1 -> coordinator  conversation msg_3h8j2k5m7n9p1q4r6s8t
    Should the parser keep comments?
    I need this before I touch the grammar.

```

The header holds `sent_at`, `id`, `kind`, `<from> -> <to>` and `conversation <id of its first message>`, separated by two spaces. Every header names its conversation, so `grep` finds every message of one. States are left out: [`inspect message`](#ripple-inspect-message) shows them. An id no message has gets `No message has the id <id>.`

## `ripple watch`

```sh
ripple watch
```

Prints the last ten messages between any agents, oldest first, then each message as it is sent, until you stop it with Ctrl-C. It shows every agent's messages, removed agents included, in the entry format of [`inspect conversation`](#ripple-inspect-conversation), and it changes nothing: a message it prints stays unread for its recipient, since only the recipient [reads](/ripple/learn/handling-messages/#read) it. It asks the daemon for new messages once a second. Once the first request has succeeded, it writes on stderr:

```text
Watching the messages of the Ripple daemon at http://127.0.0.1:7475. Stop with Ctrl-C.
```

Its output works in a pipe or a log file, such as `ripple watch | tee ripple.log`. Its bodies print as [Printed text](#printed-text) says. Ctrl-C or SIGTERM ends it with exit `0`, and so does a reader that stops reading, such as `head`. Any other error writing its output, such as a full disk, ends it with exit `1` and one line on stderr. If the daemon stops, it ends with exit `3`. So does a daemon that does not answer one of its requests in time: see [Operator requests](/ripple/reference/limits/#operator-requests). Withdrawn and abandoned questions are not messages, so it does not show them: `inspect message` shows a question's state.

## `ripple call`

```sh
ripple call <tool> ['<json arguments>'] [--body-file <path> | --body-stdin] [--token-file <path>]
```

Calls one [agent tool](/ripple/reference/tools/) as the [agent](/ripple/learn/agents-and-addresses/#agent) whose token it reads, and prints the tool's JSON. It is for a shell or a harness hook: a session whose harness gives every session the same MCP configuration, a Claude Code hook that checks the daemon at session start, or a waiter in the background. `<tool>` is the tool's name, such as `agents` or `send`, and `<json arguments>` its arguments as one JSON object, with the tool's own argument names. The daemon judges both, so a tool of a newer daemon works too. Options may stand anywhere.

**The token.** From the file [`--token-file`](#--token-file) names, else from [`RIPPLE_TOKEN`](#ripple_token). It never takes a token as an argument, and prints none: an argument that holds a token, wherever it stands, is refused, as listed below. Each check runs before any request, and a refused token is never sent.

**The body.** [`--body-file`](#--body-file) or [`--body-stdin`](#--body-stdin) sets the `body` argument, so a body needs no JSON quoting. A quoted heredoc keeps quotes, `$` and backticks as typed:

```sh
ripple call send '{"to":["reviewer"],"kind":"result","idempotency_key":"builder-lexer-1"}' --body-stdin <<'EOF'
Ready for review.
EOF
```

```json
{"receipts":[{"id":"msg_ns2exzkx78w4ht6a5j7e","conversation":"msg_ns2exzkx78w4ht6a5j7e","to":"reviewer","sent_at":"2026-12-13T18:13:26.239Z","replay":false}]}
```

**The daemon.** It reaches `http://127.0.0.1:<port>/mcp`, where `<port>` is [`RIPPLE_PORT`](#ripple_port), else `7475`. Each call is one request, and it sends no OpenCode session id: a call without one clears that agent's OpenCode session until the session's next tool call, as [Wake agents in OpenCode](/ripple/guides/wake-agents-in-opencode/) says. A `ripple call news` replaces a [news request](/ripple/learn/waiting-and-waking/#news-request) another wake path holds for the same agent, such as the [OMP extension](/ripple/guides/wake-agents-in-omp/): that one ends with `replaced: true` and stops asking. It waits for the answer for at most its tool's [time limit](/ripple/reference/limits/#ripple-call). SIGINT or SIGTERM ends it, and the daemon ends the call: a `wait` ended this way marks nothing read.

**The output.** stdout holds only the tool's JSON, on one line, then a newline, so a script parses it whole. Ripple serialises that JSON again, so its spacing may differ from the daemon's answer while its value stays the same, and DEL, C1 controls, bidi controls, U+2028 and U+2029 inside its strings print as `\uXXXX` escapes:

| Answer | stdout | stderr | Exit |
| --- | --- | --- | --- |
| a result | the result | nothing | `0` |
| a [refusal](/ripple/learn/retries/#refusal) of the tool | the refusal, `{"error":{"code","message",…}}` | `Ripple refused <tool>: <code>: <message>` | `1` |
| a refusal of the daemon itself, with its code: `token_invalid` for a rotated token, or `internal_error` when the daemon fails | `{"error":{"code":"<code>","message":"<message>"}}` | `Ripple refused <tool>: <code>: <message>` | `1` |
| a tool the daemon does not have | nothing | `Ripple refused <tool>: Tool <tool> not found` | `1` |

For example, `ripple call agents` prints the agent it acts as in `you`, and the daemon's version in `version`, where `<version>` stands for it:

```json
{"you":"builder","version":"<version>","now":"2026-12-13T18:13:25.747Z","agents":[{"name":"builder","status":"active","last_seen_at":"2026-12-13T18:13:25.736Z","waiting":false},{"name":"reviewer","status":"active","waiting":false}]}
```

In every `Ripple refused` line, the daemon's code and message print as [Printed text](#printed-text) says, so the line stays one line.

**Refusals of its own,** each on stderr, with nothing on stdout. `<path>` is the token file, `<url>` is `http://127.0.0.1:<port>` and `<error>` the error the system gives:
- no token, exit `2`: `ripple call needs an agent token: set RIPPLE_TOKEN or pass --token-file <path>.`
- `RIPPLE_TOKEN` is not an agent token, exit `2`: `RIPPLE_TOKEN does not hold an agent token (rpl_ and 43 more characters): nothing was sent.`
- an argument or a body that holds an agent or operator token, wherever it stands (a tool name, a JSON value, an option or its value, a path, the text of `--body-file` or `--body-stdin`), exit `2`, then the usage line: `ripple call takes no token as an argument: set RIPPLE_TOKEN or pass --token-file <path>. Nothing was sent.`
- the token file is not a regular file, such as a directory or a FIFO, exit `2`: `The token file <path> is not a regular file: nothing was sent.`
- the token file's text is not an agent token, with at most one trailing newline, or the file is over 1 KiB, exit `2`: `The token file <path> does not hold an agent token (rpl_ and 43 more characters): nothing was sent.` The [operator token](/ripple/learn/agents-and-addresses/#operator-token) file gets this refusal too.
- the token file cannot be read, exit `1`: `Cannot read <path>: <error>`
- on Linux and macOS, the token file grants any permission to its group or to others, exit `1`: `The token file <path> is open to other users (mode <octal>). Run chmod 600 <path>, then run the command again.`
- the tool name, or a variable of a hint header, holds a control character or another character no HTTP header can carry, such as a line break, exit `1`: `ripple call cannot send <the tool name or the variable> in an HTTP header: nothing was sent.`
- a [`--body-file`](#--body-file) it cannot read, exit `2`: `Cannot read <path>: <error>`
- the daemon answers without a Ripple body, a redirect included, exit `1`: `The Ripple daemon at <url> answered HTTP <status> without a Ripple body.`
- the daemon cannot be reached, or the connection drops before the answer, exit `3`: `Cannot reach the Ripple daemon at <url>. Start it with ripple serve.`
- the daemon does not answer within the time limit, exit `3`: `The Ripple daemon at <url> did not answer within <n> s. Restart ripple serve.`

Arguments that are not one JSON object, a third argument, both body flags, a body flag with a `body` in the JSON, and `--token-file` given twice or with an empty path are usage errors, exit `2`.

**A `send` or `reply` that exits `3`** may have been stored. Run it again with the same `idempotency_key`, its [idempotency key](/ripple/learn/retries/#idempotency-key): `replay: true` in the [receipt](/ripple/reference/tools/#send) means the first one was stored, and no second message is.

**In a Claude Code hook,** exit `2` and a stdout of JSON alone mean something of their own to Claude Code: see [From a shell or a harness hook](/ripple/guides/call-the-tools-from-your-own-code/#from-a-shell-or-a-harness-hook).

## `ripple config check`

```sh
ripple config check [--config <path>]
```

Checks a [configuration file](/ripple/learn/configuration-as-code/#configuration-file), `ripple.toml` in the current folder by default, against its schema and rules. It needs no daemon, and neither `RIPPLE_PORT` nor `RIPPLE_DATA_DIR` changes it. A valid file prints `ripple.toml is valid.` on stdout. A file with errors prints every schema or rule error on stderr, one per line, as `<path>:<line>: <message>`, and exits `1`:

```text
ripple.toml:3: Missing key agent[0].mcp_config.
ripple.toml:5: agent[0].harness must be "claude-code", "opencode", "omp" or "plugin".
```

The harness list names `plugin`. It checks the rules of each [`[[hook]]`](/ripple/reference/configuration-file/#hook) table too, but only in a file that passes the schema: a file with a schema error shows those errors alone. It also refuses a hook's `run` that names no program, at the line of `run`: see [`run`](/ripple/reference/configuration-file/#run). A TOML syntax error is reported alone, since the file cannot be read past it, at the line where the reading stopped, which can be several lines after the mistake. A missing file prints `There is no configuration file at ripple.toml. Write one, or name it with --config.` and exits `1`.

## `ripple apply`

```sh
ripple apply [--config <path>] [--dry-run] [--prune] [--rotate <name>]...
```

[Applies](/ripple/learn/configuration-as-code/#apply) a [configuration file](/ripple/reference/configuration-file/): it brings the daemon's agents, their harness configurations and the installed skill in line with it, `ripple.toml` in the current folder by default. It checks the file first, as `ripple config check` does, and stops with its errors and exit `1` when it has any. It reaches the daemon at `RIPPLE_PORT` and `RIPPLE_DATA_DIR`, then at the file's [`[daemon]`](/ripple/reference/configuration-file/#daemon) values, then at the defaults. Then it makes its [plan](/ripple/learn/configuration-as-code/#plan):

1. for each declared agent, in the file's order, at most one step: register it when the daemon does not know it, and write its [harness configuration](/ripple/reference/configuration-file/#mcp_config) with its new token; otherwise, when `--rotate` names it, give it a new token and write it there; otherwise, when its harness configuration differs from what `ripple apply` writes or is open to other users, rewrite it with the token it holds;
2. then each skill folder of [`install`](/ripple/reference/configuration-file/#install) whose copy differs from the binary's skill, in the order of `install`: install it;
3. then, with `--prune`, each active agent that the file does not declare: remove it, as [`ripple agent remove`](#ripple-agent-remove) does.

It writes each harness configuration through a temporary file beside it, `<config>.<random>.tmp`, with mode `0600`, then renames it over the configuration. A run stopped halfway can leave that file, which holds the token: where version control ignores a configuration, ignore its `*` form too, such as `.mcp.json*` for `.mcp.json`.

It runs the steps one by one and prints one line for each:

```text
Registered coordinator and wrote its configuration to /home/ada/team/.ripple/coordinator.mcp.json.
Rotated the token of builder-1 and wrote it to /home/ada/app/opencode.json.
Updated /home/ada/app-2/opencode.json for builder-2.
Installed the ripple skill <version> at /home/ada/.agents/skills/ripple/SKILL.md.
Removed builder-old.
```

`<version>` is the version of the `ripple` binary, whose skill it installs. The register and rotate lines of a [`plugin`](/ripple/reference/configuration-file/#harness) agent name its token file instead, and tell you to give it to its session: `Registered reviewer and wrote its token to /home/ada/team/.ripple/reviewer.token: give it to its session as RIPPLE_TOKEN.`

- **`--dry-run`** prints the plan, one line per step in the present tense, such as `register coordinator and write its configuration to <path>`, and changes nothing.
- **Nothing to do.** When the daemon and the files already match, it prints `Nothing to change.` and writes nothing.
- **[Drift](/ripple/learn/configuration-as-code/#drift).** Without `--prune`, it changes no undeclared agent and prints one line for each: `builder-old is active on the daemon but not declared in ripple.toml: ripple apply --prune removes it.` Removed agents are never drift.
- **Tokens.** Only registration and `--rotate` make a token, and it goes only into the agent's harness configuration. `ripple apply` never prints one.
- **Refusals.** Before any change, it refuses the whole plan, with one line per reason on stderr, then the line `ripple apply changed nothing.` and exit `1`. The reasons:
  - a declared agent was removed, and its name is never reissued: `builder-1 was removed, and a name is never reissued: declare another name in ripple.toml.`;
  - a declared agent's harness configuration holds no token, and `--rotate` does not name it: `builder-1 is registered, but <path> holds no token for it: run ripple apply --rotate builder-1 to give it a new one.`;
  - `--rotate` names an agent the file does not declare: `--rotate builder-9 names no agent that ripple.toml declares.`;
  - it would write a harness configuration in a folder its user may not write: `ripple apply cannot write <path> for builder-1: its user may not write the folder it goes in. Fix the permissions or declare another path.`;
  - two declared agents lead to one real file, through a symbolic link: `builder-1 and coordinator would share one harness configuration, <path>, and overwrite each other's token: declare another mcp_config for builder-1.`;
  - it cannot use a harness configuration: `ripple apply cannot use <path> for builder-1: <reason>. Fix the file or move it away.`, where the reason is one of `it is not valid JSON`, `it is not a JSON object`, `its mcpServers is not a JSON object` (for OpenCode, `its mcp is not a JSON object` or `its mcp.servers is not a JSON object`), `it leads to a folder`, `it leads through a symbolic link to nothing`, `it leads through . or .. under a folder that does not exist`, `it leads through too many symbolic links`, or the system's own reason for a file it cannot read or a path with too many symbolic links.
- **A failed step** stops the run with exit `1`, or `3` when the daemon went away or did not answer in time. Its stderr lists the steps already done, then `ripple apply stopped at "<step>": <reason>`, where `<step>` is the step as `--dry-run` words it, and `<reason>` why it failed. What follows depends on the stop:
  - a registration or a rotation that failed: a lost token, below;
  - a harness configuration that lost its token after the plan read it: the reason is `the file no longer holds a token for <name>.`, then `Run ripple apply again with the same options and --rotate <name> to give it a new one, leaving out --rotate for each agent registered or rotated above.`;
  - a harness configuration that can no longer be read: the reason is `ripple apply cannot use <path>: <why>.`, where `<why>` is one of the reasons a plan gives for a configuration it cannot use, above, then `Fix the file or move it away, then run ripple apply again with the same options, leaving out --rotate for each agent registered or rotated above.`;
  - any other step: `Fix it, then run ripple apply again with the same options, leaving out --rotate for each agent registered or rotated above.`, and that run continues from there.

  The advice of every stop keeps the run's options, without rotating again an agent that already got a new token.
- **A lost token.** A registration or a rotation that fails may leave the daemon with a token that never reached the agent's harness configuration. After a rotation that issued one, the old token no longer works either. This holds when the write of the configuration failed and when the request to the daemon failed, whether refused or never answered. It holds too when the daemon's answer holds no token of the form that [`ripple agent add`](#ripple-agent-add) requires, and `ripple apply` then writes nothing for that agent. The message says `The daemon may have registered <name> with a token that never reached its configuration.`, or for a rotation `The daemon may have given <name> a new token that never reached its configuration, and then its old token no longer works.`, then `Fix it, then run ripple apply again with the same options and --rotate <name>, leaving out --rotate for each agent registered or rotated above.`: `--rotate` gives the agent a new token.
- **Interrupted.** SIGINT, or SIGTERM on Linux and macOS, during `ripple apply` without `--dry-run` lets the step under way finish, so a token the daemon issued still reaches its file, then stops the run before the next step. Its stderr lists the steps already done, then `ripple apply stopped at "<step>": interrupted by <signal>.`, where `<step>` is the next step it planned and `<signal>` is `SIGINT` or `SIGTERM`, and `Run ripple apply again with the same options to finish, leaving out --rotate for each agent registered or rotated above.` It exits with 128 plus the signal's number: `130` for SIGINT, `143` for SIGTERM. A second signal changes nothing: the first names the stop and its exit code. A signal during the last step lets the run finish, with exit `0`. On Linux and macOS, SIGHUP is ignored for the whole run, so `nohup ripple apply`, or a closed terminal, lets it finish every step. A script's background job (`ripple apply &`) stops this way on Ctrl+C too, although `sh` ignores SIGINT for it. An interrupted `ripple apply` exits on its own, so a script goes on after it: check its exit, with `ripple apply || exit` or `set -e`. When the daemon accepts a request and never answers it, a signal does not stop `ripple apply` until the request gives up. The request gives up at [the limit of operator requests](/ripple/reference/limits/#operator-requests): a registration or a rotation then stops as a lost token, and a removal as a failed step, both with exit `3`. When a harness configuration never opens, such as a named pipe nobody writes, `ripple apply` waits until it is killed with SIGKILL.
- **Interrupted on Windows x64.** Ctrl+C stops `ripple apply` as SIGINT does above, with exit `130`. Windows has no SIGTERM. Ctrl+Break and `taskkill /F` end `ripple apply` at once, mid-step, with nothing printed and exit `58` and `1`. Bun's `subprocess.kill` ends it the same way, with nothing printed, and exits `130` for SIGINT or `143` for SIGTERM, the codes of a clean stop: only the stop message on stderr tells them apart. A registration or a rotation that a kill interrupts may leave a [lost token](#ripple-apply). Plain `taskkill` cannot end `ripple apply`, which finishes every step.

See [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/).

## `ripple skill install`

```sh
ripple skill install [--dir <path>]...
```

Writes the agent [skill](/ripple/learn/agents-and-addresses/#skill) embedded in this binary to `~/.agents/skills/ripple/SKILL.md` and `~/.claude/skills/ripple/SKILL.md`, or to `<path>/ripple/SKILL.md` for each `--dir`. It needs no daemon. See [Install the agent skill](/ripple/guides/install-the-agent-skill/).

## `ripple skill print`

Writes the agent [skill](/ripple/learn/agents-and-addresses/#skill) embedded in this binary to stdout.

## `ripple wake install omp`

```sh
ripple wake install omp [--dir <path>]...
```

To [wake](/ripple/learn/waiting-and-waking/#wake) an agent that runs in OMP, writes the OMP extension embedded in this binary to `extensions/ripple.ts` in OMP's user agent folder: the folder `PI_CODING_AGENT_DIR` names when it is set and not empty, or else `~/.omp/agent`, with `PI_CONFIG_DIR` in place of `.omp` when that is set. With `--dir`, it writes `<path>/extensions/ripple.ts` for each `--dir` instead, such as a named profile's `~/.omp/profiles/<name>/agent` or a project's `.omp`. It replaces an earlier copy whole, needs no daemon and no token, and prints one line for each file it wrote, with the version. OMP loads the extension in its next new session. A folder it cannot write fails with exit code 1 and a line that names the file and the reason, and leaves an earlier copy whole. `omp` is the only harness it takes; any other word is a usage error (exit code 2). See [Wake agents in OMP](/ripple/guides/wake-agents-in-omp/).

## `ripple --version`

Prints this binary's version, in the form `<major>.<minor>.<patch>`.

## `ripple --help`

Prints the list of commands.
