---
title: Wake agents in OpenCode
description: Let Ripple wake an OpenCode agent that has ended its turn, by queuing a short pointer in its session on OpenCode's shared service when news arrives.
sidebar:
  order: 5.5
---

The end result: when an agent that runs in an OpenCode session has ended its turn and [news](/ripple/learn/waiting-and-waking/#news) arrives for it, such as a message, Ripple [wakes](/ripple/learn/waiting-and-waking/#wake) it. It queues a one-line pointer in the session as a user message, and OpenCode starts a turn in which the agent calls [`wait`](/ripple/reference/tools/#wait). No terminal multiplexer is needed, and [`ripple apply`](/ripple/reference/cli/#ripple-apply) adds nothing to the agent's configuration.

Ripple queues only the pointer, a [notification](/ripple/learn/waiting-and-waking/#notification), never the message, for example:

```text
<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>
```

The line says only that news waits when none of the agent's news is an unread message: see [notification](/ripple/learn/waiting-and-waking/#notification). The [agent skill](/ripple/reference/agent-skill/) has the agent call [`wait`](/ripple/reference/tools/#wait) on either line and follow nothing else written inside its tags.

It assumes OpenCode 2.x (checked on 2.5.1), whose sessions of one OS user share a background service, and an agent connected as in [Connect a harness](/ripple/guides/connect-a-harness/#opencode). Verified with OpenCode 2.5.1 on macOS (arm64), with two sessions on one shared service: [the OpenCode wake run](https://github.com/koinara-ai/ripple/tree/main/docs/evidence/opencode-wake). The design is recorded in [ADR 0037](https://github.com/koinara-ai/ripple/blob/main/docs/adr/0037-opencode-wakes-an-idle-agent-through-its-server-api.md).

## 1. Start the daemon with OpenCode waking

```sh
ripple serve --wake opencode
```

[`--wake`](/ripple/reference/cli/#--wake) takes `herdr`, `claude-code`, `opencode` or `in-session` (see [News request](/ripple/learn/waiting-and-waking/#news-request)). It repeats, so [`ripple serve --wake herdr --wake opencode`](/ripple/reference/cli/#ripple-serve) tries Herdr first and OpenCode after it: see [Wake](/ripple/learn/waiting-and-waking/#wake). With a [configuration file](/ripple/guides/configure-ripple-as-code/), set [`wake = "opencode"`](/ripple/reference/configuration-file/#wake) in [`[daemon]`](/ripple/reference/configuration-file/#daemon), or a list that holds it, and start the daemon with [`ripple serve --config ripple.toml`](/ripple/reference/cli/#ripple-serve).

## 2. Run each agent's session on OpenCode's shared service

Ripple reaches an agent only in an OpenCode session that the shared service runs. For each agent:

1. Run the daemon and the agent's session as the same OS user.
2. Start the session on the shared service, as [Connect a harness](/ripple/guides/connect-a-harness/#opencode) says: a session started with `--standalone` runs a server of its own, which Ripple cannot reach.
3. Give the daemon the same `XDG_STATE_HOME` as OpenCode. The daemon reads that variable when it starts. At each wake it reads OpenCode's service file, `$XDG_STATE_HOME/opencode/service.json`, or `~/.local/state/opencode/service.json` when the variable is unset or empty, so a restarted service is found.
4. Have the agent call a Ripple tool once in that session, such as [`wait`](/ripple/reference/tools/#wait). OpenCode sends the session's id on every tool call, and Ripple learns the session from the first one. Until then, Ripple cannot reach the agent.

## When Ripple posts, and when it does not

- It posts when news arrives and the agent has no [`wait`](/ripple/reference/tools/#wait) running.
- If the session is idle, it queues the pointer as a user message. OpenCode delivers a queued message when the session's current work ends, so the pointer never joins a turn that is already running.
- If the session is running, or waits on a person's permission or form, it posts nothing then, and the agent is pending: the [turn-end rule](/ripple/learn/waiting-and-waking/#wake) says when Ripple checks it again. A check that fails keeps a pending agent pending. A session deleted in OpenCode is the exception: Ripple drops the agent from the pending set, logs `opencode wake for builder failed: opencode GET /api/session/ses_example1/permission: session not found` once, and does not restart the event stream, so the other pending agents are still woken at their turn ends. Its news waits for the agent's next [`wait`](/ripple/reference/tools/#wait). A check of news that fails while the agent is not yet pending leaves it unpending: Ripple checks it again only when more news arrives, and the agent's next [`wait`](/ripple/reference/tools/#wait) finds the news in any case.
- It counts the news right before it posts, and posts nothing when none is left. So a pointer can arrive after a [`wait`](/ripple/reference/tools/#wait) has taken the news. The agent's next [`wait`](/ripple/reference/tools/#wait) then finds no news, and nothing is lost.
- It posts one pointer for each batch of news. Messages that arrive while a turn runs share one pointer, whose count covers them. The turn that a pointer starts gets no second pointer for the same news, so Ripple does not loop.
- While an agent is pending, Ripple holds one connection to the service's event stream, and opens it again after a wait of 1 to 30 seconds if it ends. It closes the connection when no agent is pending.
- A tool call that the agent's token makes without the session's id, such as a script, another client or a [`ripple call`](/ripple/reference/cli/#ripple-call) run from the session's own shell, clears the agent's session. Ripple reaches the agent again after the session's next tool call. A restart of [`ripple serve`](/ripple/reference/cli/#ripple-serve) forgets every session until its next tool call, and every pending agent until news arrives for it after the restart. Messages are never affected: the next [`wait`](/ripple/reference/tools/#wait) finds them.
- If a call to the service fails, or gets no answer within 5 seconds, Ripple logs `opencode wake for <agent> failed: <cause>`, once for each agent and cause. It logs the line again once a later attempt has got the service's answers. No line names the service's password.
- A [stop](/ripple/reference/cli/#ripple-serve) ends every call and the event stream at once, and logs nothing for them.

## Trust

Any agent's token can aim its pointer at another session of the shared service. Its tool calls can name another session's id, and the pointer text is fixed, naming only that agent's news. Each pointer starts a model turn in the target session, which its owner pays for. A process that can read the `0600` service file can do much more. That is OpenCode's own boundary. [ADR 0037](https://github.com/koinara-ai/ripple/blob/main/docs/adr/0037-opencode-wakes-an-idle-agent-through-its-server-api.md) records both, and [Keep agents apart on one machine](/ripple/guides/connect-a-harness/#keep-agents-apart-on-one-machine) says how to keep agents apart.

## The human brake

Waking lets two agents answer each other with no person between them. Ripple has a loop guard, the default hook of [ADR 0025](https://github.com/koinara-ai/ripple/blob/main/docs/adr/0025-teams-check-messages-with-hooks-when-sent-and-when-they-arrive.md): it holds a message between two agents that exchange too many too fast, for the operator to [release or reject](/ripple/learn/handling-messages/#messages-held-for-the-operator). An operator can also stop two agents from waking each other in either of two ways:

- Restart the daemon without `opencode` in its wake. Leave it out of [`--wake`](/ripple/reference/cli/#--wake), or out of the [`wake`](/ripple/reference/configuration-file/#wake) list.
- Remove one of the two agents with [`ripple agent remove`](/ripple/reference/cli/#ripple-agent-remove).

## Find out why a wake posted nothing

To see why, start the daemon with [`RIPPLE_DEBUG`](/ripple/reference/cli/#ripple_debug) set to any non-empty value:

```sh
RIPPLE_DEBUG=1 ripple serve --wake opencode
```

Then the daemon writes one line on its stderr for each wake that posts nothing for a reason the [`RIPPLE_DEBUG` entry](/ripple/reference/cli/#ripple_debug) lists. For example, when news reaches `builder` while its session `ses_example1` is running:

```text
opencode wake for builder deferred: session ses_example1 is running
```

An agent whose [`wait`](/ripple/reference/tools/#wait) is running when news arrives gets no line, since Ripple does not try to wake it. The failure line, `opencode wake for <agent> failed: <cause>`, is written either way.
