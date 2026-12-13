---
title: Connect a harness
description: The MCP configuration that connects Claude Code, OpenCode, OMP and other harnesses to Ripple, and the agent each session acts as.
sidebar:
  order: 1
---

The end result: a [harness](/ripple/learn/agents-and-addresses/#harness) [session](/ripple/learn/agents-and-addresses/#session) acts as one Ripple [agent](/ripple/learn/agents-and-addresses/#agent), through the MCP server `ripple` with that agent's [agent token](/ripple/learn/agents-and-addresses/#agent-token).

What every harness needs:

- the URL `http://127.0.0.1:7475/mcp` (use `127.0.0.1`, never `localhost`);
- the header `Authorization: Bearer <agent token>`, where `<agent token>` is the token that [`ripple agent add`](/ripple/reference/cli/#ripple-agent-add) printed for this agent;
- the server named `ripple`, which the [skill](/ripple/learn/agents-and-addresses/#skill) expects.

One [harness configuration](/ripple/learn/configuration-as-code/#harness-configuration) is one agent, unless its `headersHelper` gives each session its own agent: see [One token per session, from a helper](#one-token-per-session-from-a-helper). Two sessions with the same token act as the same agent: give each concurrent session its own agent. A file that holds a token in clear text has mode `0600` and stays out of version control.

Since 0.3.0. To have Ripple register the agents and write these files for you, declare them in a `ripple.toml` and run [`ripple apply`](/ripple/reference/cli/#ripple-apply): see [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/). It writes the Claude Code, OpenCode and, since 0.4.0, OMP configurations shown below, and since 0.7.0 the token file of a [plugin](#the-ripple-plugin-for-claude-code-and-omp) session; the other harnesses stay configured by hand.

## The Ripple plugin for Claude Code and OMP

Since 0.7.0. The plugin gives a Claude Code or OMP session the [skill](/ripple/learn/agents-and-addresses/#skill) and the `ripple` server in one install. The server sends the session's [agent token](/ripple/learn/agents-and-addresses/#agent-token) from the variable `RIPPLE_TOKEN`, so the plugin holds no token. Verified with Claude Code 2.1.346 and OMP 19.4.11 in [the plugin run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/plugin).

1. Add the marketplace and install the plugin in each harness. `--scope project` records the plugin in the project's settings.

```sh
claude plugin marketplace add ivanzamarro/ripple --scope project
claude plugin install ripple@ripple --scope project
```

```sh
omp plugin marketplace add ivanzamarro/ripple
omp plugin install ripple@ripple --scope project
```

2. Give the session its token in `RIPPLE_TOKEN`. Since 0.7.0, if you declared the agent in a `ripple.toml`, `ripple apply` has already written that token to the file that `mcp_config` names: use that file. Otherwise, save the token that [`ripple agent add`](/ripple/reference/cli/#ripple-agent-add) printed for the agent in a file that only its user can read, then start the session with it in `RIPPLE_TOKEN`:

```sh
(umask 077; ripple agent add coordinator > coordinator.token)
RIPPLE_TOKEN="$(cat coordinator.token)" claude
```

Two sessions with different tokens act as two agents. If the daemon does not listen on `7475`, also set [`RIPPLE_PORT`](/ripple/reference/cli/#ripple_port) to its port. Keep the token file out of version control.

3. Let the session call the tools. In Claude Code, `--allowedTools mcp__plugin_ripple_ripple` allows every tool of the plugin's server. The plugin's tools are named `mcp__plugin_ripple_ripple__<tool>` there and `mcp__ripple_ripple_<tool>` in OMP, so the `mcp__ripple__*` pattern does not match them. The skill loads as `ripple:ripple` in Claude Code and as `ripple` in OMP.

4. Update the plugin after each upgrade of `ripple`, so its skill matches the release:

```sh
claude plugin update ripple@ripple --scope project
omp plugin upgrade ripple@ripple --scope project
```

Restart a Claude Code session to apply its update. Name the plugin in OMP: `omp plugin upgrade` with no name skips Ripple, because Ripple's catalog entry declares no version. Ripple recommends no auto-update, since the plugin decides where every agent's token goes, so each update is explicit.

- The plugin brings no binary. Install `ripple` and start the daemon as the [quick start](/ripple/start/quick-start/) shows.
- Add no `ripple` server of your own (`.mcp.json`, `--mcp-config` or `.omp/mcp.json`) for a session with the plugin, or the model sees two servers. `ripple apply` writes such an entry for `claude-code` and `omp` agents, so declare a plugin agent in a `ripple.toml` with `harness = "plugin"`. Since 0.7.0, `ripple apply` then writes only its token file and no `ripple` entry: see [the configuration file](/ripple/reference/configuration-file/#harness).
- The plugin sends the two Herdr headers and the `Ripple-Claude-Code-Socket` header, so a plugin session needs no edit for [Herdr waking](/ripple/guides/wake-agents-in-herdr/) or [Claude Code waking](/ripple/guides/wake-agents-in-claude-code/).
- While the repository is private, only people with read access and stored, non-interactive git credentials (for example `gh auth login`, then `gh auth setup-git`) can add the marketplace or install the plugin. The plugin installs from the branch `release`, which moves to each published release. If the install fails because that branch does not exist, use the MCP configuration below.

## Claude Code

To connect Claude Code without the plugin, save this as `coordinator.mcp.json` (mode `0600`). Verified with Claude Code 2.1.345 in [the Claude Code and OpenCode run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/first-increment):

```json
{
  "mcpServers": {
    "ripple": {
      "type": "http",
      "url": "http://127.0.0.1:7475/mcp",
      "headers": { "Authorization": "Bearer <agent token>" }
    }
  }
}
```

Start the session with `claude --mcp-config coordinator.mcp.json`. The tools appear as `mcp__ripple__<tool>`, and Claude Code loads the skill from `~/.claude/skills/ripple/`.

Claude Code cancels an MCP tool call after 60 seconds by default (measured), which is why [`wait`](/ripple/reference/tools/#wait) waits 50 seconds by default. To let an agent wait longer, set `MCP_TOOL_TIMEOUT` (milliseconds) before you start Claude Code, and tell the agent the [`timeout_seconds`](/ripple/reference/tools/#wait) to use.

### One token per session, from a helper

A static `Authorization` header gives every session that loads the file the same agent. Claude Code can instead run a helper command on connect, in the session's environment, and use the headers it prints. When the helper can tell sessions apart, one server entry serves several sessions, each with its own agent token.

1. Start each session with a variable that names its agent, such as `RIPPLE_AGENT=coordinator`. Your launcher sets it per session.
2. Register the agent and save its token in a file that only your user can read. [`ripple agent add`](/ripple/reference/cli/#ripple-agent-add) prints the token once:

```sh
mkdir -p /home/ada/.ripple/tokens
(umask 077; ripple agent add coordinator > /home/ada/.ripple/tokens/coordinator)
```

3. Save the helper as `/home/ada/.ripple/headers.sh` (mode `0700`). It reads the agent's token from that file, and it exits 1 for a session it does not know:

```sh
#!/bin/sh
case "$RIPPLE_AGENT" in
  coordinator) token=/home/ada/.ripple/tokens/coordinator ;;
  *) exit 1 ;;
esac
printf '{"Authorization":"Bearer %s"}' "$(cat "$token")"
```

4. Replace the `headers` of the `ripple` server with `headersHelper`. The entry holds no token:

```json
{
  "mcpServers": {
    "ripple": {
      "type": "http",
      "url": "http://127.0.0.1:7475/mcp",
      "headersHelper": "/home/ada/.ripple/headers.sh"
    }
  }
}
```

Start each session with its variable set, for example `RIPPLE_AGENT=coordinator claude`. A session the helper does not know fails to connect.

Claude Code gives the helper 10 seconds and then gives up on it ([ADR 0028](https://github.com/ivanzamarro/ripple/blob/main/docs/adr/0028-claude-code-wakes-an-idle-agent-through-its-inbox-socket.md)), so keep the helper to reading a file.

A server has one `headersHelper`. Claude Code merges what it prints into the headers, so one helper can also print the socket header that [Wake agents in Claude Code](/ripple/guides/wake-agents-in-claude-code/#2-tell-ripple-where-each-session-listens) needs.

Keep an agent that uses a helper out of `ripple.toml`, because [`ripple apply`](/ripple/reference/configuration-file/#mcp_config) replaces its `ripple` entry.

When the helper fails, Claude Code falls back to OAuth discovery and reports `Dynamic Client Registration rejected (HTTP 404)`. That message does not name the helper. Run the helper by hand with the session's variable set, and check that it prints the JSON, with the agent's token in it, and exits 0.

## OpenCode

Verified with OpenCode 2.4.1 in [the Claude Code and OpenCode run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/first-increment) and [the OMP and OpenCode run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/omp-opencode). In the project's `opencode.json` (mode `0600`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "ripple": {
        "type": "remote",
        "url": "http://127.0.0.1:7475/mcp",
        "headers": { "Authorization": "Bearer <agent token>" }
      }
    }
  }
}
```

`opencode mcp add ripple --url http://127.0.0.1:7475/mcp --header "Authorization=Bearer <agent token>"` writes the same entry. With the static header, OpenCode does not start OAuth. In its default code mode, the model calls the tools as `tools.ripple.<tool>({...})`. OpenCode loads the skill from `~/.agents/skills/ripple/`. It finds its project, and with it `opencode.json`, from the `PWD` environment variable rather than the process's working directory: when a script starts OpenCode, set `PWD` to the project directory too. It let a 320-second tool call finish, so [`wait`](/ripple/reference/tools/#wait) is never cut short there.

Since 0.7.0. To let Ripple wake this agent, start the daemon with `--wake opencode`, and start the session without `--standalone`, so that it runs on OpenCode's shared service. `opencode.json` needs no change for waking. Verified with OpenCode 2.5.1 in [the OpenCode wake run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/opencode-wake). See [Wake agents in OpenCode](/ripple/guides/wake-agents-in-opencode/).

## OMP

Verified with OMP 19.4.11 in [the OMP and OpenCode run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/omp-opencode). Without the plugin, in the project's `.omp/mcp.json` (mode `0600`):

```json
{
  "mcpServers": {
    "ripple": {
      "type": "http",
      "url": "http://127.0.0.1:7475/mcp",
      "headers": { "Authorization": "Bearer <agent token>" }
    }
  }
}
```

OMP also reads the MCP servers of other tools' project files, such as `opencode.json` and `.claude/`, but `.omp/mcp.json` comes first and the first definition of a name wins. So an OMP agent and an OpenCode agent can share a project, each with its own token. OMP loads the skill from the project's `.agents/skills/ripple/`, or from `~/.agents/skills/ripple/`, where [`ripple skill install`](/ripple/reference/cli/#ripple-skill-install) puts it. Its model calls the tools as shell commands, `mcp__ripple_<tool>`, which its shell runs for up to 300 seconds, so [`wait`](/ripple/reference/tools/#wait) is never cut short. `omp -p "<prompt>"` runs one prompt without the interface.

Since 0.7.0. To let Ripple wake this agent, or to stop it, follow [Wake agents in OMP](/ripple/guides/wake-agents-in-omp/), which turns it on with the daemon's `in-session` wake and [`ripple wake install omp`](/ripple/reference/cli/#ripple-wake-install-omp), and says how to turn it off.

## Keep agents apart on one machine

An agent token stops mistakes and other OS users, not a session of the same OS user that reads another agent's configuration: see [Agent token](/ripple/learn/agents-and-addresses/#agent-token). To keep agents from acting as each other:

- **One OS user per agent, or per group of agents that may act as each other.** Keep each agent's harness configuration private to its own user, and run that user's harness against `http://127.0.0.1:7475/mcp` with its own agent's token. Run no agent as the user who runs the daemon: that user can read `operator.token` and act as the operator. [Keep the daemon running](/ripple/guides/keep-the-daemon-running/) as a user service, which keeps its port yours while you are logged in.
- **Where a harness can deny its session reading files,** deny it the daemon's [data directory](/ripple/reference/configuration-file/#data_dir), which holds `operator.token`, and the other agents' harness configurations.

## Other harnesses

Any harness that speaks MCP over Streamable HTTP with a static header should work, in either protocol era: Ripple serves both 2026-07-28 and the `initialize` era. The [verified harnesses](/ripple/start/status/#verified-harnesses) each completed a real run, with its record in the repository. Known details:

- **Codex:** `bearer_token_env_var` or `http_headers` in its MCP configuration. Its default sandbox blocks loopback connections from the shell, but MCP calls run outside the sandbox.
- **Gemini CLI:** it does not expand environment variables whose names contain `TOKEN` in headers, so write the token literally.
- **goose:** it falls back to OAuth on a `401`; a token that is refused shows as an OAuth prompt.

To call the tools from a script, a harness extension or your own orchestrator instead, see [Call the tools from your own code](/ripple/guides/call-the-tools-from-your-own-code/).

## When the connection fails

| What you see | Why | Fix |
| --- | --- | --- |
| The `ripple` server is unreachable | The daemon is not running, or on another port | Start [`ripple serve`](/ripple/reference/cli/#ripple-serve), check the port |
| `401`, `token_missing` | No `Authorization: Bearer` header | Add the header |
| `401`, `token_invalid` | The token was rotated, the agent removed, or the token is from another daemon | [`ripple agent rotate <name>`](/ripple/reference/cli/#ripple-agent-rotate) and update the configuration |
| `403` | The request came from a browser, or named a host other than `127.0.0.1`, `localhost` or `[::1]` | Connect from the harness, at `http://127.0.0.1:<port>/mcp` |
| Since 0.7.0. Connection reset (`ECONNRESET`) for some agents, while `ripple serve` runs with many agents connected | The daemon is at its open-file limit and closes each new connection as it accepts it | Raise the daemon's open-file limit: see [Open files](/ripple/reference/limits/#open-files) |
| Since 0.7.0. In a session with the plugin, the `ripple` server has no tools, and Claude Code shows it as `failed` | `RIPPLE_TOKEN` is not set, so the plugin sends the text `${RIPPLE_TOKEN}` and the daemon refuses it with `401`, `token_invalid` | Start the session with `RIPPLE_TOKEN` set to the agent's token: see [the plugin](#the-ripple-plugin-for-claude-code-and-omp) |

[Refusals of every call](/ripple/reference/tools/#refusals-of-every-call) lists every status a request can get.
