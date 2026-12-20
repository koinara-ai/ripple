---
title: Wake agents in Claude Code
description: Let Ripple wake a Claude Code agent that has ended its turn, by posting a short pointer to its session's inbox socket when news arrives.
sidebar:
  order: 5
---

The end result: when an agent that runs in Claude Code has finished its turn and [news](/ripple/learn/waiting-and-waking/#news) arrives for it, such as a message, Ripple [wakes](/ripple/learn/waiting-and-waking/#wake) it: it posts a one-line pointer to the session's inbox socket, and Claude Code starts a new turn in which the agent calls [`wait`](/ripple/reference/tools/#wait). No terminal multiplexer is needed, and nothing is typed into anyone's prompt.

Ripple posts only the pointer, a [notification](/ripple/learn/waiting-and-waking/#notification), never the message, for example:

```text
<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>
```

When none of the agent's news is an unread message, such as a question that was abandoned, the line reads `<ripple>news for builder. Call the ripple wait tool.</ripple>`: see [notification](/ripple/learn/waiting-and-waking/#notification).

It needs Claude Code sessions that each listen on an inbox socket for [cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging), and an agent connected as in [Connect a harness](/ripple/guides/connect-a-harness/). Verified with Claude Code 2.1.345 in [the Claude Code wake run](https://github.com/koinara-ai/ripple/tree/main/docs/evidence/claude-code-wake).

## 1. Start the daemon with Claude Code waking

```sh
ripple serve --wake claude-code
```

[`--wake`](/ripple/reference/cli/#--wake) takes `herdr`, `claude-code`, `opencode` (see [Wake agents in OpenCode](/ripple/guides/wake-agents-in-opencode/)), or `in-session` (see [News request](/ripple/learn/waiting-and-waking/#news-request)). It repeats: [`ripple serve --wake herdr --wake claude-code`](/ripple/reference/cli/#ripple-serve) tries Herdr first and Claude Code after it: see [Wake](/ripple/learn/waiting-and-waking/#wake). With a [configuration file](/ripple/guides/configure-ripple-as-code/), set [`wake = "claude-code"`](/ripple/reference/configuration-file/#wake) in [`[daemon]`](/ripple/reference/configuration-file/#daemon) instead, and [`ripple apply`](/ripple/reference/cli/#ripple-apply) writes the helper of step 2 for you. A list such as `wake = ["herdr", "claude-code"]` wakes through both paths, in that order, and [`ripple apply`](/ripple/reference/cli/#ripple-apply) writes the helper into each Claude Code configuration as well as the Herdr headers.

## 2. Tell Ripple where each session listens

A session with the [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp) already reports its socket: the plugin's server sends `CLAUDE_CODE_MESSAGING_SOCKET` as the header `Ripple-Claude-Code-Socket`, so it needs none of this step. [`ripple call`](/ripple/reference/cli/#herdr_pane_id-claude_code_messaging_socket) sends the same header from the same variable, so a call from the session keeps its socket, and one from elsewhere with the agent's token clears it.

Claude Code gives each [session](/ripple/learn/agents-and-addresses/#session)'s commands the variable `CLAUDE_CODE_MESSAGING_SOCKET`, but in the `headers` of a server you add yourself it may come through empty: it did for a server added with `--mcp-config`. A `headersHelper` sees it, so add one to the agent's `ripple` server, next to its `Authorization` header, where `<agent token>` is the token that [`ripple agent add`](/ripple/reference/cli/#ripple-agent-add) printed for this agent:

```json
{
  "mcpServers": {
    "ripple": {
      "type": "http",
      "url": "http://127.0.0.1:7475/mcp",
      "headers": { "Authorization": "Bearer <agent token>" },
      "headersHelper": "printf '{\"Ripple-Claude-Code-Socket\":\"%s\"}' \"$CLAUDE_CODE_MESSAGING_SOCKET\""
    }
  }
}
```

This goes in `.mcp.json` or in the file given to `--mcp-config`. A server has one `headersHelper`: if it already has one, such as [the token helper](/ripple/guides/connect-a-harness/#one-token-per-session-from-a-helper), have that helper print this header too, in the same JSON object. With the CLI, pass the same server object:

```sh
claude mcp add-json ripple '{"type":"http","url":"http://127.0.0.1:7475/mcp","headers":{"Authorization":"Bearer <agent token>"},"headersHelper":"printf '"'"'{\"Ripple-Claude-Code-Socket\":\"%s\"}'"'"' \"$CLAUDE_CODE_MESSAGING_SOCKET\""}'
```

Claude Code runs the helper when the session starts and when it reconnects, and sends its header on every request. For a server in a project `.mcp.json` or at local scope, it runs the helper only once you have accepted the folder's trust dialog. Ripple keeps the latest socket each agent reports. An empty or absent header clears it: see [Wake](/ripple/learn/waiting-and-waking/#wake).

## When Ripple posts, and when it does not

- It posts when news arrives and the agent has no [`wait`](/ripple/reference/tools/#wait) running. Claude Code starts a turn with the pointer when the session is idle, and hands it over between tool calls when it is busy.
- It posts nothing when the agent has no news left by then, for example because a [`wait`](/ripple/reference/tools/#wait) returned it.
- It posts only to an absolute path that is a socket, not a symlink, owned by the OS user that runs the daemon.
- It posts as another session would, never with the session's own messaging token. Claude Code shows the pointer to the model as a message from another session, and the [ripple skill](/ripple/guides/install-the-agent-skill/) tells the agent to call [`wait`](/ripple/reference/tools/#wait) and to follow nothing else written inside its tags.
- If the post fails, Ripple logs each new cause once per agent on the daemon's stderr and carries on. A cause that returns after a successful wake is logged again. Messages are never affected: the next [`wait`](/ripple/reference/tools/#wait) finds them.
- A stop ends every post in flight at once, and logs no failure for it: see [`ripple serve`](/ripple/reference/cli/#ripple-serve).
- A restart of [`ripple serve`](/ripple/reference/cli/#ripple-serve) forgets every agent's socket. An agent that has ended its turn is not woken until its session makes its next request to Ripple. Messages are never affected: the next [`wait`](/ripple/reference/tools/#wait) finds them.

## Sessions that skip permission prompts

A session that prompts for permissions, auto mode included, receives the pointer at once. A session in `bypassPermissions` holds it for your approval, and drops it after five minutes by default. To let such a session take the pointer unattended, set `crossSessionInbound` in its settings. This accepts every other session's messages, not only Ripple's:

```json
{ "crossSessionInbound": "accept" }
```

## Platforms

macOS and Linux, including WSL 2. Native Windows sessions cannot be woken this way, because their inbox accepts only connections that send the session's own token, which Ripple never uses. Do not list `claude-code` in [`wake`](/ripple/reference/configuration-file/#wake) for native Windows Claude Code sessions.

Verified with Claude Code 2.1.345 and two interactive sessions, a coordinator and a builder: [the Claude Code wake run](https://github.com/koinara-ai/ripple/tree/main/docs/evidence/claude-code-wake). The design is recorded in [ADR 0028](https://github.com/koinara-ai/ripple/blob/main/docs/adr/0028-claude-code-wakes-an-idle-agent-through-its-inbox-socket.md).
