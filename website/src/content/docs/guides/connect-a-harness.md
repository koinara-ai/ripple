---
title: Connect a harness
description: The MCP configuration that connects Claude Code, OpenCode, OMP and other harnesses to Ripple, one agent per configuration.
sidebar:
  order: 1
---

The end result: a [harness](/ripple/learn/agents-and-addresses/#harness) [session](/ripple/learn/agents-and-addresses/#session) acts as one Ripple [agent](/ripple/learn/agents-and-addresses/#agent), through the MCP server `ripple` with that agent's [agent token](/ripple/learn/agents-and-addresses/#agent-token).

What every harness needs:

- the URL `http://127.0.0.1:7475/mcp` (use `127.0.0.1`, never `localhost`);
- the header `Authorization: Bearer <agent token>`, where `<agent token>` is the token that [`ripple agent add`](/ripple/reference/cli/#ripple-agent-add) printed for this agent;
- the server named `ripple`, which the [skill](/ripple/learn/agents-and-addresses/#skill) expects.

One [harness configuration](/ripple/learn/configuration-as-code/#harness-configuration) is one agent. Two sessions with the same token act as the same agent: give each concurrent session its own agent. A file that holds a token in clear text has mode `0600` and stays out of version control.

Since 0.3.0. To have Ripple register the agents and write these files for you, declare them in a `ripple.toml` and run [`ripple apply`](/ripple/reference/cli/#ripple-apply): see [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/). It writes the Claude Code, OpenCode and, since 0.4.0, OMP configurations shown below; the other harnesses stay configured by hand.

## Claude Code

Verified with Claude Code 2.1.345 in [the Claude Code and OpenCode run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/first-increment). Save this as `coordinator.mcp.json` (mode `0600`):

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

## OMP

Verified with OMP 19.4.11 in [the OMP and OpenCode run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/omp-opencode). In the project's `.omp/mcp.json` (mode `0600`):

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

[Refusals of every call](/ripple/reference/tools/#refusals-of-every-call) lists every status a request can get.
