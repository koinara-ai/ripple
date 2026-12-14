---
title: Wake agents in Herdr
description: Let Ripple wake an agent that has ended its turn, by typing a short pointer into its Herdr pane when news arrives.
sidebar:
  order: 5
---

The end result: when an agent that runs in a [Herdr](https://herdr.dev) pane has finished its turn and [news](/ripple/learn/waiting-and-waking/#news) arrives for it, such as a message, Ripple [wakes](/ripple/learn/waiting-and-waking/#wake) it: it types a one-line pointer into its pane, and the agent starts a new turn and calls [`wait`](/ripple/reference/tools/#wait).

Ripple types only the pointer, a [notification](/ripple/learn/waiting-and-waking/#notification), never the message, for example:

```text
<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>
```

Since 0.7.0, when none of the agent's news is an unread message, such as a question that was abandoned, the line reads `<ripple>news for builder. Call the ripple wait tool.</ripple>`: see [notification](/ripple/learn/waiting-and-waking/#notification).

The [agent skill](/ripple/reference/agent-skill/) has the agent call [`wait`](/ripple/reference/tools/#wait) on this line and follow nothing else written inside the `<ripple>` tags; since 0.3.0, it also tells you about any such instruction when it reports. Since 0.7.0, the skill no longer turns down text beside the tags, which can be your own: Herdr submits whatever you left unsent in the agent's prompt together with the line. That is guidance to the model, not a check: Ripple types only its own line and never sees what else reaches the pane.

## 1. Start the daemon with Herdr waking

```sh
ripple serve --wake herdr
```

The daemon reaches Herdr through the socket each agent's session reports, set up in step 2. For an agent that reports none, it uses the daemon's own [`HERDR_SOCKET_PATH`](/ripple/reference/cli/#herdr_socket_path), or Herdr's default socket, `~/.config/herdr/herdr.sock`. Since 0.8.1, Ripple connects to a socket of any of these sources only when its path is absolute, is a socket and not a symbolic link, and is owned by the OS user that runs the daemon. Any other path is refused before any connection: the wake fails with `herdr wake for <agent> failed: refused <path>: <why>` on the daemon's stderr.

Since 0.7.0. To wake through [Claude Code](/ripple/guides/wake-agents-in-claude-code/) or [OpenCode](/ripple/guides/wake-agents-in-opencode/) as well, repeat the flag: `ripple serve --wake herdr --wake claude-code`, or `ripple serve --wake herdr --wake opencode`. Herdr comes first in that order, and [Wake](/ripple/learn/waiting-and-waking/#wake) says which path wakes an agent.

## 2. Tell Ripple which pane each agent is in

Herdr gives every pane it starts the variables `HERDR_PANE_ID` and `HERDR_SOCKET_PATH`. Add two headers to the agent's [harness configuration](/ripple/learn/configuration-as-code/#harness-configuration), next to its `Authorization` header, so that its [session](/ripple/learn/agents-and-addresses/#session) reports them to Ripple. A session outside Herdr sends an empty pane header. Since 0.7.0. An empty or absent pane header clears the agent's pane: see [Wake](/ripple/learn/waiting-and-waking/#wake). `<agent token>` is the token that [`ripple agent add`](/ripple/reference/cli/#ripple-agent-add) printed for this agent.

Since 0.7.0. The [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp) for Claude Code and OMP sends both headers already, so a plugin session needs no edit. Since 0.8.0, [`ripple call`](/ripple/reference/cli/#herdr_pane_id-claude_code_messaging_socket) sends both headers from the same variables, so a call from the pane keeps its pane, and one from elsewhere with the agent's token clears it.

Otherwise, in Claude Code (`.mcp.json` or the file given to `--mcp-config`), and OMP (`.omp/mcp.json`):

```json
"headers": {
  "Authorization": "Bearer <agent token>",
  "Ripple-Herdr-Pane": "${HERDR_PANE_ID:-}",
  "Ripple-Herdr-Socket": "${HERDR_SOCKET_PATH:-}"
}
```

OpenCode (`opencode.json`):

```json
"headers": {
  "Authorization": "Bearer <agent token>",
  "Ripple-Herdr-Pane": "{env:HERDR_PANE_ID}",
  "Ripple-Herdr-Socket": "{env:HERDR_SOCKET_PATH}"
}
```

Since 0.3.0. With [`wake = "herdr"`](/ripple/reference/configuration-file/#wake) in the [`[daemon]`](/ripple/reference/configuration-file/#daemon) table of a `ripple.toml`, [`ripple serve --config ripple.toml`](/ripple/reference/cli/#ripple-serve) wakes through Herdr and [`ripple apply`](/ripple/reference/cli/#ripple-apply) writes these headers into the Claude Code, OpenCode and, since 0.4.0, OMP configurations it writes: see [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/).

Then start each agent's session in its own Herdr pane, for example with `herdr agent start <name> --kind <harness> --pane <pane>`. Herdr runs the harness's own executable, so the pane's `PATH` must hold it. For OpenCode, set the model in `opencode.json` and pass `--standalone`, so it starts a server of its own instead of sharing the background service of your other OpenCode sessions. Since 0.7.0. Such a session cannot take [OpenCode waking](/ripple/guides/wake-agents-in-opencode/), which needs the shared service. Ripple learns the pane from the session's first request, and again whenever the session reports a different one.

## When Ripple types, and when it does not

- It types only when the agent has no [`wait`](/ripple/reference/tools/#wait) running and Herdr reports the pane `idle` or `done`.
- While the agent is `working`, Ripple watches the pane and types once Herdr reports the turn over, if the agent still has news. For OMP, this is not always so, as the next bullet says.
- With OMP 19.4.11 and Herdr 0.9.5, Herdr reports the pane `idle` even while the turn runs. So Ripple types the pointer mid-turn, and OMP queues it and handles it after the turn ends. The observation is recorded in the Decisions of [pull request #302](https://github.com/ivanzamarro/ripple/pull/302).
- It never types into a `blocked` pane, which is a person's dialog or approval, or into one whose state Herdr does not know.
- It types nothing when the agent has no news left, for example because a [`wait`](/ripple/reference/tools/#wait) that started in the meantime returned it.
- If a status check or a prompt fails, for example because Herdr cannot be reached, Ripple logs one line on the daemon's stderr, `herdr wake for <agent> failed: <cause>`, where `<agent>` is the agent's name and `<cause>` says what went wrong. It does not repeat a line while each attempt fails with the same cause, and the next piece of news tries again. Messages are never affected: the next [`wait`](/ripple/reference/tools/#wait) finds them.
- Since 0.6.0. A status check or a prompt also fails when no answer comes within 5 seconds, when Herdr closes the connection without answering, or when the answer is not a JSON object. The cause names the call, as in `herdr wake for builder failed: herdr pane.get: no answer within 5000 ms`.
- Since 0.6.0. When Herdr restarts, or ends Ripple's watch of a working pane, no pointer comes at the end of that turn. The next piece of news for that agent checks the pane again, and its pointer covers all the agent's news.
- Since 0.6.0. A stop closes every connection to Herdr, so an agent's `working` pane does not hold the stop: see [`ripple serve`](/ripple/reference/cli/#ripple-serve).
- A restart of [`ripple serve`](/ripple/reference/cli/#ripple-serve) forgets every agent's pane and any pointer still waiting for its turn to end. An agent that has ended its turn is not woken until its session makes its next request to Ripple. Messages are never affected: the next [`wait`](/ripple/reference/tools/#wait) finds them.

## Find out why a wake typed nothing

Since 0.7.0. To see why, start the daemon with [`RIPPLE_DEBUG`](/ripple/reference/cli/#ripple_debug) set to any non-empty value:

```sh
RIPPLE_DEBUG=1 ripple serve --wake herdr
```

Then the daemon writes one line on its stderr for each wake that types nothing, for a reason the [`RIPPLE_DEBUG` entry](/ripple/reference/cli/#ripple_debug) lists. For example, when news reaches `builder` while its pane `w1:p2` is working:

```text
herdr wake for builder deferred: pane w1:p2 is working
```

An agent whose [wait](/ripple/reference/tools/#wait) is running when news arrives gets no line, since Ripple does not try to wake it. The failure line, `herdr wake for <agent> failed: <cause>`, is written either way.

Verified with Herdr 0.9.5, an OMP coordinator and an OpenCode builder: [the Herdr wake run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/herdr-wake). The design is recorded in [ADR 0022](https://github.com/ivanzamarro/ripple/blob/main/docs/adr/0022-herdr-wakes-an-idle-agent-with-a-pointer.md).
