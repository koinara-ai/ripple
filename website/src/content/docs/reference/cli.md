---
title: Command line
description: Every ripple command, its options, its output and its exit codes.
sidebar:
  order: 1
---

One `ripple` binary is both the daemon and the operator's command line. Results go to stdout, everything else to stderr.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Done. |
| `1` | Refused or failed. The reason is on stderr. |
| `2` | Usage error. |
| `3` | No daemon could be reached. |

## Environment

| Variable | Used by | Meaning |
| --- | --- | --- |
| `RIPPLE_DATA_DIR` | every command | The daemon's data directory, when `--data-dir` is not given. |
| `RIPPLE_PORT` | every command | The daemon's port, when `--port` is not given. Default `7475`. |

The default data directory is `$XDG_DATA_HOME/ripple` (by default `~/.local/share/ripple`) on Linux and macOS, and `%LOCALAPPDATA%\ripple` on Windows.

## `ripple serve`

```sh
ripple serve [--port <n>] [--data-dir <path>] [--wake herdr]
```

Runs the daemon in the foreground until it gets SIGINT or SIGTERM. Port `0` takes a free port. Once it is ready, it prints one line on stderr:

```text
ripple 0.1.0 serving http://127.0.0.1:7475/mcp with data in /home/ada/.local/share/ripple
```

- It listens on `127.0.0.1` only.
- It creates the data directory with mode `700`. On Linux and macOS it refuses to start, with exit `1`, when the directory is open to other users.
- It holds the store `ripple.db` exclusively, so a second daemon on the same data directory exits `1`.
- While it runs, `operator.token` in the data directory lets operator commands reach it. The file is deleted when the daemon stops.
- With `--wake herdr`, it wakes an idle agent that runs in a Herdr pane by typing a pointer to its news into the pane. See [Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/).
- On SIGINT or SIGTERM it stops taking requests, ends every agent's [`wait`](/ripple/reference/tools/#wait) with the no-news result, lets the running requests finish, and exits `0`.

## `ripple agent add`

```sh
ripple agent add <name>
```

Registers an agent and prints its token on stdout, once. Ripple keeps only a hash of it, so save it now:

```sh
(umask 077; ripple agent add builder-1 > builder-1.token)
```

Put the token in that agent's MCP configuration as the header `Authorization: Bearer <token>`. A name is 1 to 32 lowercase letters, digits and `-`, starting with a letter and not ending with `-`. A name is never reissued, even after its agent is removed. See [Agents and addresses](/ripple/learn/agents-and-addresses/).

## `ripple agent rotate`

```sh
ripple agent rotate <name>
```

Prints a new token for the agent on stdout, once, as `agent add` does. The old token stops working at once, and a [`wait`](/ripple/reference/tools/#wait) the agent is running with it ends with `token_invalid`: put the new token in the agent's MCP configuration and reconnect its harness. A removed agent cannot get a new token, and the command exits `1`.

## `ripple agent remove`

```sh
ripple agent remove <name>
```

Revokes the agent's token at once, and a [`wait`](/ripple/reference/tools/#wait) the agent is running ends with `token_invalid`. The agent stays listed as `removed`, its messages are kept, and its name is never given to another agent. In the same change, every pending question the agent asked or was asked becomes abandoned, naming the agent removed, so an answer to it is refused. The other agent of each such question learns of it from its next `wait`. It prints what it did:

```text
Removed builder-1 and abandoned 2 pending questions.
```

It prints `Removed builder-1.` when no question was pending. Removing an agent that is already removed changes nothing and prints `builder-1 was already removed.`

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

## `ripple inspect inbox`

```sh
ripple inspect inbox <agent>
```

Lists an agent's open messages, oldest first, without their content, as the agent's [`inbox`](/ripple/reference/tools/#inbox) tool does. It changes nothing, and it shows every page:

```text
ID                        SENT AT                   FROM         KIND      STATE   CONVERSATION              QUESTION
msg_3h8j2k5m7n9p1q4r6s8t  2026-12-11T09:30:12.345Z  coordinator  note      unread  msg_3h8j2k5m7n9p1q4r6s8t
msg_7k2m9x4q8r1t5v3w6y0z  2026-12-11T09:31:02.118Z  coordinator  question  unread  msg_7k2m9x4q8r1t5v3w6y0z  pending
```

`QUESTION` is `pending`, `answered by <id>` or `abandoned` for a question, and empty for any other kind. An agent with no open messages prints nothing on stdout and says so on stderr. A removed agent's inbox can still be inspected.

## `ripple inspect message`

```sh
ripple inspect message <id>
```

Shows one message with its content and states. It changes nothing: inspecting an unread message leaves it unread. It prints one line for each field that has a value, a blank line, then the body as it was sent:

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

The fields are `id`, `kind`, `from`, `to`, `conversation`, `reply to`, `sent at`, `state`, `read at`, `acknowledged at`, `question` and `idempotency key`. `state` is the recipient's state, and `question` reads as in [`inspect inbox`](#ripple-inspect-inbox). An id no message has gets `No message has the id <id>.`

## Refusals

A refusal is one line on stderr, with exit `1`. A command that names an agent no one registered gets `No agent is named "<name>". ripple agent list shows the agents.`

## `ripple skill install`

```sh
ripple skill install [--dir <path>]...
```

Writes the agent skill embedded in this binary to `~/.agents/skills/ripple/SKILL.md` and `~/.claude/skills/ripple/SKILL.md`, or to `<path>/ripple/SKILL.md` for each `--dir`. It needs no daemon. See [Install the agent skill](/ripple/guides/install-the-agent-skill/).

## `ripple skill print`

Writes the agent skill embedded in this binary to stdout.

## `ripple --version`

Prints the version, such as `0.1.0`.

## `ripple --help`

Prints the list of commands.
