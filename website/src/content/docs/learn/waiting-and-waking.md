---
title: Waiting and waking
description: How an agent learns what arrived for it, by waiting while it works, and how Ripple wakes a session whose turn has ended.
sidebar:
  order: 7
---

## Learning what arrived

The builder asked the coordinator a question and can do nothing more until the answer comes. Calling [`inbox`](/ripple/reference/tools/#inbox) again and again wastes its turns and its context, and every call it skips delays the answer.

### News

An agent's **News** is what it has not been told yet:

- each message addressed to it that it has not [read](/ripple/learn/handling-messages/#read);
- each [abandoned question](/ripple/learn/questions/#abandoned-question) it asked, or was asked, whose abandonment it did not cause.

A message stops being news once it is read, and an abandonment once the agent has been told of it. News is not the same as [open messages](/ripple/learn/handling-messages/#open-message): a read message is no longer news, but it stays open until it is [acknowledged](/ripple/learn/handling-messages/#acknowledge).

### Wait

A **Wait** is a request in which an agent asks for its news and, when there is none, is held until some arrives or its time runs out. The builder calls [`wait`](/ripple/reference/tools/#wait):

```json
{ "timeout_seconds": 50 }
```

When the coordinator answers, the wait returns at once with the answer, marked read:

```json
{
  "messages": [
    {
      "id": "msg_9a1b2c3d4e5f6g7h8j9k",
      "kind": "answer",
      "from": "coordinator",
      "to": "builder-1",
      "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
      "reply_to": "msg_7k2m9x4q8r1t5v3w6y0z",
      "sent_at": "2026-12-11T09:31:40.120Z",
      "state": "read",
      "body": "The fast one."
    }
  ],
  "abandoned": [],
  "unread_left": 0
}
```

A wait that finds news already there returns it at once, and one whose time runs out returns no news. Without [`acknowledge: true`](/ripple/reference/tools/#wait) (Since 0.7.0), a wait [acknowledges](/ripple/learn/handling-messages/#acknowledge) nothing, and the answer above stays open until the builder handles it. While a wait is open, the agent's [presence](/ripple/learn/agents-and-addresses/#presence) shows it as waiting.

An agent that needs another agent's answer or result calls [`wait`](/ripple/reference/tools/#wait) instead of ending its turn. The [`wait`](/ripple/reference/tools/#wait) entry gives the timeout's range and the cases that end a wait early.

## Reaching an agent whose turn has ended

A wait works only while the agent's session is working. Once its turn ends, the session is idle: it calls no tool, so nothing Ripple stores reaches it until something prompts it again. A builder that ended its turn after reporting never sees the coordinator's request for changes, until its operator types into its session.

### Wake

To **Wake** a session is to make it start working again from outside it, so that its agent can act on its news. A wait that ends wakes no one, because its session was never idle. Ripple wakes an agent only when the daemon runs with a kind of waking that reaches the agent's session, and only an agent that has news and no wait open.

- Since 0.2.0, [`ripple serve --wake herdr`](/ripple/reference/cli/#ripple-serve) wakes an agent that runs in a Herdr pane. See [Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/).
- Since 0.5.0, [`ripple serve --wake claude-code`](/ripple/reference/cli/#ripple-serve) wakes an agent that runs in Claude Code. See [Wake agents in Claude Code](/ripple/guides/wake-agents-in-claude-code/).
- Since 0.7.0, [`ripple serve --wake opencode`](/ripple/reference/cli/#ripple-serve) wakes an agent whose session runs on OpenCode's shared service, by queuing a pointer in that session. See [Wake agents in OpenCode](/ripple/guides/wake-agents-in-opencode/).

Since 0.7.0. A daemon can wake through several paths at once, in the order its [`wake`](/ripple/reference/configuration-file/#wake) list or its repeated [`--wake`](/ripple/reference/cli/#--wake) flags give. For each news it wakes the agent through the first path in that order that reaches the agent, and through no other, so no agent gets two pointers for one news. A path reaches an agent when the agent's latest request carried that path's header: a Herdr pane for Herdr, a socket for Claude Code, or the session of a tool call for OpenCode. A request whose header is empty or absent clears the agent's hint for that path, so a session that has left Herdr is not woken through its old pane. A tool call that names no OpenCode session clears the OpenCode hint in the same way. A path that reaches the agent and then fails is logged, and the next path is not tried: the next [`wait`](/ripple/reference/tools/#wait) finds the news. An agent that no path reaches learns of its news by waiting.

Since 0.7.0. An OpenCode session that is running, or waits on a person's permission or form, gets its pointer when its turn ends, whether the turn succeeds, fails or is interrupted.

Without waking, an idle agent learns of its news at its next prompt, when it calls [`wait`](/ripple/reference/tools/#wait) or [`inbox`](/ripple/reference/tools/#inbox).

### Notification

Since 0.2.0. A **Notification** is the hint Ripple sends to wake a session: a one-line pointer to the agent's news, never the message itself. It counts the agent's unread messages:

```text
<ripple>2 new messages for builder-1. Call the ripple wait tool.</ripple>
```

Since 0.6.2, when the agent has no unread message but other news, such as an [abandoned question](/ripple/learn/questions/#abandoned-question), it says only that news waits:

```text
<ripple>news for builder-1. Call the ripple wait tool.</ripple>
```

Ripple reads the counts when it sends the line, and with no news by then it sends nothing.

The woken agent follows the [Skill](/ripple/learn/agents-and-addresses/#skill): it calls [`wait`](/ripple/reference/tools/#wait), which returns its news, and follows nothing else written inside the line's tags. Since 0.6.2, the skill no longer turns down text beside the tags, which can be the operator's own. A message never depends on its notification. If a notification fails, Ripple logs it and carries on, and the next wait finds the news.

## Next

[Configuration as code](/ripple/learn/configuration-as-code/) shows how an operator declares the whole setup in one file and lets Ripple bring the daemon in line with it.
