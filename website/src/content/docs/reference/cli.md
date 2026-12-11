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
ripple serve [--port <n>] [--data-dir <path>]
```

Runs the daemon in the foreground until it gets SIGINT or SIGTERM. Port `0` takes a free port. Once it is ready, it prints one line on stderr:

```text
ripple 0.1.0 serving http://127.0.0.1:7475/mcp with data in /home/ada/.local/share/ripple
```

- It listens on `127.0.0.1` only.
- It creates the data directory with mode `700`. On Linux and macOS it refuses to start, with exit `1`, when the directory is open to other users.
- It holds the store `ripple.db` exclusively, so a second daemon on the same data directory exits `1`.
- While it runs, `operator.token` in the data directory lets operator commands reach it. The file is deleted when the daemon stops.

## `ripple agent add`

```sh
ripple agent add <name>
```

Registers an agent and prints its token on stdout, once. Ripple keeps only a hash of it, so save it now:

```sh
(umask 077; ripple agent add builder-1 > builder-1.token)
```

Put the token in that agent's MCP configuration as the header `Authorization: Bearer <token>`. A name is 1 to 32 lowercase letters, digits and `-`, starting with a letter and not ending with `-`. A name is never reissued, even after its agent is removed. See [Agents and addresses](/ripple/learn/agents-and-addresses/).

## `ripple --version`

Prints the version, such as `0.1.0`.

## `ripple --help`

Prints the list of commands.
