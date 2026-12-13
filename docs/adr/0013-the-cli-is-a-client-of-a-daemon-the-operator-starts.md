# The CLI is a client of a daemon that the operator starts

One `ripple` binary is both the daemon and the command line. `ripple serve` runs the daemon in the foreground. It is the only command that opens the store (ADR 0012). Every operator command is an HTTP client of that daemon, and nothing starts the daemon implicitly. A harness reaches the daemon over HTTP and cannot start it, so the daemon has to be running before any agent session starts. Starting it is therefore the operator's first step, and every other command can rely on it.

- **`ripple serve`.** It runs until it gets SIGINT or SIGTERM and logs to stderr. In order, it:
  1. creates the data directory if it is missing;
  2. opens the store exclusively, and exits 1 if another daemon holds it;
  3. runs the missing migrations;
  4. listens, and exits 1 if the port is taken;
  5. prints one line on stderr with its version, its MCP URL and its data directory.
- **Port.** 7475 by default ("RIPL" on a phone keypad, unassigned in IANA's registry). `--port`, or else `RIPPLE_PORT`, sets another one. `--port 0` takes a free port, which tests read from the startup line; `RIPPLE_PORT=0` is a usage error, since no client could find that port. (Amended: RIPPLE_PORT=0 is a usage error and only --port 0 takes a free port, #492.) The MCP endpoint is `http://127.0.0.1:7475/mcp`. The daemon listens on loopback. Local security model of the daemon decides the `Host` and `Origin` checks and whether anything beyond loopback is ever allowed.
- **Data directory.** `--data-dir`, or else `RIPPLE_DATA_DIR`. Otherwise `$XDG_DATA_HOME/ripple` (by default `~/.local/share/ripple`) on Linux and macOS, and `%LOCALAPPDATA%\ripple` on Windows. Inboxes are the user's data, not disposable state, so it is the data directory rather than XDG's state directory, which Herdr Mail uses.
- **Stop.** On SIGINT or SIGTERM the daemon stops accepting requests and ends every wait with the no-news result (ADR 0008). It then lets running requests finish, closes the store and exits 0. A crash loses nothing that was committed (ADR 0004).
- **Operator commands.** `ripple agent add|rotate|remove|list` (ADR 0002) and `ripple inspect inbox <agent>` and `ripple inspect message <id>` send HTTP requests to the daemon's operator API. It is served under `/operator/` on the same listener as `/mcp`, with one route per use case. The daemon runs the use case and the CLI prints its result. Inspection changes no state (ADR 0004). An agent token never opens the operator API, and the agent tools offer no operator operation. Local security model of the daemon decides how the CLI proves that it speaks for the operator.
- **Reaching the daemon.** The CLI connects to `127.0.0.1` at `RIPPLE_PORT`, else, for `ripple apply`, the `[daemon]` port of its `ripple.toml` (ADR 0024), else 7475. When nothing answers, the command fails at once with exit code 3 and says so: `Cannot reach the Ripple daemon at http://127.0.0.1:7475. Start it with ripple serve.` It exits 1 before connecting when `operator.token` names another port or none (ADR 0016). (Amended: the `[daemon]` port by ADR 0024; the port check by issue #160.) `ripple call` reads no `operator.token` and no `ripple.toml`: it connects to `RIPPLE_PORT`, else 7475, with the same message when nothing answers. (Amended: `ripple call`, [ADR 0045](0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md).)
- **Exit codes.** 0 done, 1 refused or failed, 2 usage error, 3 daemon unreachable, 130 or 143 for a `ripple apply` that SIGINT or SIGTERM interrupted. (Amended: 130 and 143 added for an interrupted `ripple apply`, 128 plus the signal's number as a shell reports it, [ADR 0024](0024-a-ripple-toml-declares-the-setup-and-ripple-apply-converges-to-it.md).)
- **No daemon needed.** `ripple skill install|print` (ADR 0007), `ripple --version` and `ripple --help` use neither the daemon nor the store.
- **Keeping it running** is up to the operator: a terminal, a multiplexer pane such as Herdr's, or a user service. The setup docs give a launchd agent and a systemd user unit that run `ripple serve`.
- **Agents speak MCP only.** One `ripple` command acts as an agent, `ripple call`, for a session that shares its harness's MCP configuration with another agent, a harness hook or a background waiter (ADR 0009): it reads the agent's token from `--token-file` or `RIPPLE_TOKEN` (ADR 0002) and calls the daemon's `/mcp` tools as an MCP client, so the tools stay the only interface agents have. (Amended: `ripple call` added, with `--token-file`, [ADR 0045](0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md).)

## Considered Options

- **The CLI opens the store itself**, so that it works while the daemon is down, with file permissions as the operator's credential. ADR 0012 gives the reasons against a second process on the store. A CLI that reads a local file could also never manage a daemon on another machine.
- **Starting the daemon from the CLI when it is down**, as Herdr Mail does with a detached process and a 3 s backoff. The daemon would run unsupervised, with its logs in a file, and detaching works differently on Windows. Harnesses would not benefit, because they connect over HTTP and cannot start anything. An operator who skipped `ripple serve` would find a daemon running that they never started.
- **`ripple start` and `ripple stop` with a PID file:** the same detaching problems. A signal or a service manager already stops the daemon cleanly.
- **`ripple service install`, writing launchd and systemd units:** code for each OS and none for Windows, where documentation does the same job.
- **A Unix socket for the operator**, as Orca and Herdr Mail use. Windows needs named pipes instead, and two transports would mean two sets of tests. One HTTP listener serves agents and the operator.
- **Operator operations as MCP tools.** On `/mcp` the agents would see them. On a second MCP endpoint, the CLI would need an MCP client library for what a few JSON requests do.
- **Agent commands in the CLI now:** the default sandboxes of Codex and Cursor block loopback connections from the shell, so a CLI is no safe main path for agents ([What each harness needs to use Ripple](https://github.com/ivanzamarro/ripple/issues/5)), and the first increment needs none. (Amended: `ripple call` came later for sessions and hooks that can run a shell, and the harness's MCP entry stays the main path, [ADR 0045](0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md).)
- **Other ports:** 7777 is Codex's experimental message board, and 3000, 4321, 5173 and 8080 are common development servers.
- **`~/Library/Application Support/ripple` on macOS:** one rule for Linux and macOS keeps the docs short.

## Consequences

- Registering an agent needs a running daemon. The quick start begins with `ripple serve`.
- Harness configurations use `http://127.0.0.1:<port>/mcp`, never `localhost`, which can resolve to `::1` first while the daemon listens on IPv4.
- A harness session that starts while the daemon is down finds the `ripple` MCP server unreachable, and the skill tells the agent to ask its operator. A daemon restart is invisible to a harness between calls, because the daemon keeps no MCP session in either protocol era (ADR 0003). A wait in progress fails, and the skill already says what to do then (ADR 0008).
- Upgrading means stopping the daemon, replacing the binary, starting it again so that it migrates the store, then running `ripple skill install`. A CLI and a daemon of different versions can still meet, and Wire format and versioning decides how they notice.
- If the operator's credential is a file in the data directory, the CLI finds that directory with the same rule as `ripple serve`.
