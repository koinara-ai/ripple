---
title: Wake agents in OMP
description: Let Ripple wake an OMP agent that has ended its turn, through a Ripple extension in the session that waits for news and sends a short pointer when the session is idle.
sidebar:
  order: 5.6
---

The end result: when an agent that runs in an OMP session has ended its turn and [news](/ripple/learn/waiting-and-waking/#news) arrives for it, such as a message, Ripple [wakes](/ripple/learn/waiting-and-waking/#wake) it. A Ripple extension inside the session waits for the news, and when the session is idle with nothing waiting for you, it sends a one-line pointer as a user message. OMP starts a turn in which the agent calls [`wait`](/ripple/reference/tools/#wait). No terminal multiplexer is needed.

The pointer is a [notification](/ripple/learn/waiting-and-waking/#notification), never the message, for example:

```text
<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>
```

The line says only that news waits when none of the agent's news is an unread message: see [notification](/ripple/learn/waiting-and-waking/#notification). The [agent skill](/ripple/reference/agent-skill/) has the agent call [`wait`](/ripple/reference/tools/#wait) on either line and follow nothing else written inside its tags.

It needs an agent connected as in [Connect a harness](/ripple/guides/connect-a-harness/#omp). Verified with OMP 19.4.11 on macOS (arm64), with two long-lived sessions waking each other: [the OMP wake run](https://github.com/koinara-ai/ripple/tree/main/docs/evidence/omp-wake). The design is recorded in [ADR 0043](https://github.com/koinara-ai/ripple/blob/main/docs/adr/0043-omp-wakes-an-idle-agent-through-an-extension.md).

## 1. Start the daemon with in-session waking

Add `in-session` to [`wake`](/ripple/reference/configuration-file/#wake) in [`[daemon]`](/ripple/reference/configuration-file/#daemon), alone or in a list with the other wake paths, and start the daemon with [`ripple serve --config ripple.toml`](/ripple/reference/cli/#ripple-serve):

```toml
[daemon]
wake = "in-session"
```

Without it, the extension's request is refused, and the extension logs `wake_not_bound` once and then backs off to one attempt every 30 seconds.

## 2. Install the extension

```sh
ripple wake install omp
```

It writes the extension embedded in your `ripple` binary to `extensions/ripple.ts` in OMP's user agent folder, `~/.omp/agent` unless [`PI_CODING_AGENT_DIR`](/ripple/reference/cli/#pi_coding_agent_dir) names another. For a named OMP profile, or for one project, name the folder that holds `extensions/`: [`ripple wake install omp --dir ~/.omp/profiles/<name>/agent`](/ripple/reference/cli/#ripple-wake-install-omp), or `--dir .omp` in the project. See [`ripple wake install omp`](/ripple/reference/cli/#ripple-wake-install-omp). Run it again after each upgrade of `ripple`.

## 3. Start a new session with the agent's token

OMP loads extensions only when a session starts, so start a new session after the install. The extension acts as the agent whose token is in the session's `RIPPLE_TOKEN`, and reaches the daemon on [`RIPPLE_PORT`](/ripple/reference/cli/#ripple_port), always at `127.0.0.1`. A session with [the plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp) reads the same two variables, so it needs nothing more. A session configured with `.omp/mcp.json` needs them set too, to the same token and port as that file. Read the token from the file that holds it as you start OMP, so it never appears on a command line or in your shell's history:

```sh
RIPPLE_TOKEN="$(cat coordinator.token)" omp
```

The commands OMP runs for the agent can inherit `RIPPLE_TOKEN` from its environment, as in a plugin session, so treat what they run as able to act as the agent.

With no `RIPPLE_TOKEN`, the extension logs one line and does nothing. Only the main session waits for news: a subagent session, a `/tan` clone included, does nothing.

## When the extension sends, and when it does not

- It waits for news while no turn runs: from the session's start and each end of a turn, until the next turn starts.
- It sends the pointer only when the session is idle and no tool approval or plan review waits for you. Otherwise it keeps the count and sends it once, at the next end of a turn, or the next moment between turns, when nothing waits.
- It sends one pointer for each batch of news. Messages that arrive while a turn runs share one pointer, whose count covers them. A pointer the agent ignores is not repeated until more news arrives.
- A count it keeps can be out of date by the time it sends: if a [`wait`](/ripple/reference/tools/#wait) took the news meanwhile, the agent's next [`wait`](/ripple/reference/tools/#wait) finds nothing, and nothing is lost.
- It marks nothing read. Messages are never affected: the next [`wait`](/ripple/reference/tools/#wait) finds them.
- If the daemon cannot be reached, refuses the token, or answers in a way it cannot read, it logs one fixed line for that cause and asks again after 1, 2, 4, 8, 16, then 30 seconds. It logs again once the daemon answers. No line names the token or the daemon's text. A restart of [`ripple serve`](/ripple/reference/cli/#ripple-serve) loses the daemon's pending marks, so news that waited before the restart is announced only with the next news.
- Its lines go to OMP's log file, under `~/.omp/logs/`, not to the session's screen.

## The human brake

Waking lets two agents answer each other with no person between them. Ripple has a loop guard, the default hook of [ADR 0025](https://github.com/koinara-ai/ripple/blob/main/docs/adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md): it holds the 61st message between two agents within 10 minutes by default, for the operator to [release or reject](/ripple/learn/handling-messages/#messages-held-for-the-operator). An operator can also stop two agents from waking each other in any of these ways:

- Restart the daemon without `in-session` in its [`wake`](/ripple/reference/configuration-file/#wake) list. The extension logs `wake_not_bound` once and then backs off to one attempt every 30 seconds.
- Delete the installed extension, `extensions/ripple.ts`, and start a new session.
- Start OMP with `omp --no-extensions`.
- Remove one of the two agents with [`ripple agent remove`](/ripple/reference/cli/#ripple-agent-remove).

## Trust

While the daemon is down, the extension of every main OMP session asks for it again at least every 30 seconds, sending the session's token to `127.0.0.1` each time. Any user of the machine who binds the daemon's port while it is stopped collects those tokens, and can answer each request with news: that starts a turn in every idle main OMP session and feeds it whatever its [`wait`](/ripple/reference/tools/#wait) returns. On a machine shared with other users, [keep the daemon running](/ripple/guides/keep-the-daemon-running/) as a user service, so its port stays yours, and end the OMP sessions before you stop the daemon for long.

OMP's background daemon runs with the environment of the session that started it, `RIPPLE_TOKEN` included, and can outlive that session. Keep each agent's token in a file only you can read, as [the plugin's setup](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp) writes it with `umask 077`. [ADR 0043](https://github.com/koinara-ai/ripple/blob/main/docs/adr/0043-omp-wakes-an-idle-agent-through-an-extension.md) records this.

## Turn it off

Delete `extensions/ripple.ts` from the folder you installed it in, and start a new session. To stop it for every OMP agent at once, restart the daemon without `in-session` in its wake list.
