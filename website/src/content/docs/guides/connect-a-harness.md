---
title: Connect a harness
description: The MCP configuration that connects Claude Code, OpenCode and other harnesses to Ripple, one agent per configuration.
sidebar:
  order: 1
---

The end result: a harness session acts as one Ripple agent, through the MCP server `ripple` with that agent's token.

What every harness needs:

- the URL `http://127.0.0.1:7475/mcp` (use `127.0.0.1`, never `localhost`);
- the header `Authorization: Bearer <token>`, with the token that `ripple agent add` printed for this agent;
- the server named `ripple`, which the skill expects.

One configuration is one agent. Two sessions with the same token act as the same agent: give each concurrent session its own agent. A file that holds a token in clear text has mode `0600` and stays out of version control.

## Claude Code

Verified with Claude Code 2.1.345. Save this as `coordinator.mcp.json` (mode `0600`):

```json
{
  "mcpServers": {
    "ripple": {
      "type": "http",
      "url": "http://127.0.0.1:7475/mcp",
      "headers": { "Authorization": "Bearer rpl_..." }
    }
  }
}
```

Start the session with `claude --mcp-config coordinator.mcp.json`. The tools appear as `mcp__ripple__<tool>`, and Claude Code loads the skill from `~/.claude/skills/ripple/`.

Claude Code cancels an MCP tool call after 60 seconds by default (measured), which is why `wait` waits 50 seconds by default. To let an agent wait longer, set `MCP_TOOL_TIMEOUT` (milliseconds) before you start Claude Code, and tell the agent the `timeout_seconds` to use.

## OpenCode

Verified with OpenCode 2.4.1. In the project's `opencode.json` (mode `0600`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "ripple": {
        "type": "remote",
        "url": "http://127.0.0.1:7475/mcp",
        "headers": { "Authorization": "Bearer rpl_..." }
      }
    }
  }
}
```

`opencode mcp add ripple --url http://127.0.0.1:7475/mcp --header "Authorization=Bearer rpl_..."` writes the same entry. With the static header, OpenCode does not start OAuth. In its default code mode, the model calls the tools as `tools.ripple.<tool>({...})`. OpenCode loads the skill from `~/.agents/skills/ripple/`. It finds its project, and with it `opencode.json`, from the `PWD` environment variable rather than the process's working directory: when a script starts OpenCode, set `PWD` to the project directory too. It let a 320-second tool call finish, so `wait` is never cut short there.

## Other harnesses

Any harness that speaks MCP over Streamable HTTP with a static header should work, in either protocol era: Ripple serves both 2026-07-28 and the `initialize` era. Only Claude Code and OpenCode are verified for v0.1. Known details:

- **Codex:** `bearer_token_env_var` or `http_headers` in its MCP configuration. Its default sandbox blocks loopback connections from the shell, but MCP calls run outside the sandbox.
- **Gemini CLI:** it does not expand environment variables whose names contain `TOKEN` in headers, so write the token literally.
- **goose:** it falls back to OAuth on a `401`; a token that is refused shows as an OAuth prompt.

## When the connection fails

| What you see | Why | Fix |
| --- | --- | --- |
| The `ripple` server is unreachable | The daemon is not running, or on another port | Start `ripple serve`, check the port |
| `401`, `token_missing` | No `Authorization: Bearer` header | Add the header |
| `401`, `token_invalid` | The token was rotated, the agent removed, or the token is from another daemon | `ripple agent rotate <name>` and update the configuration |
