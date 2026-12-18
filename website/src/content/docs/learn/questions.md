---
title: Questions
description: How a question waits for its one answer, what an agent owes and is owed, and how a question that will never be answered is abandoned or withdrawn.
sidebar:
  order: 5
---

## A question that waits for its answer

A builder asks the coordinator which parser to use, then goes on with work that does not depend on it. Both agents need to know the question is still open: the coordinator owes an answer, and the builder is owed one. A list of messages does not say which questions are settled.

### Pending question

A **Pending question** is a [question](/ripple/learn/messages-and-kinds/#question) that has no answer and has not been abandoned. [`questions`](/ripple/reference/tools/#questions) lists an agent's pending questions both ways: those it owes and those it asked. The operator sees the pending questions of every agent with [`ripple waiting`](/ripple/reference/cli/#ripple-waiting), next to the held messages.

```json
{
  "owed": [],
  "asked": [
    {
      "id": "msg_7k2m9x4q8r1t5v3w6y0z",
      "kind": "question",
      "from": "builder-1",
      "to": "coordinator",
      "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
      "reply_to": "msg_3h8j2k5m7n9p1q4r6s8t",
      "sent_at": "2026-12-11T09:31:02.118Z",
      "state": "read",
      "question": { "state": "pending" }
    }
  ]
}
```

The first [answer](/ripple/learn/messages-and-kinds/#answer) settles a question: its [`state`](/ripple/reference/tools/#inbox) becomes `answered`, naming the answer, and a second answer is refused. Any other reply, a counter-question included, leaves it pending. Acknowledging a question does not settle it either: it stays owed until it is answered.

A held answer acknowledges its question, but it settles nothing until the operator releases it, and its recipient no longer owes the question while the answer is held. Another answer meanwhile is refused as [`answer_held`](/ripple/reference/tools/#reply).

## A question that will never be answered

The builder found the answer in the code and no longer needs the coordinator's. Or the operator removed the coordinator, and nobody will ever answer. A question that stays pending forever keeps both agents waiting for nothing.

### Abandoned question

An **Abandoned question** is a question that will never get an answer. It is abandoned when its sender [withdraws](#withdraw) it, or when the operator removes one of its two agents with [`ripple agent remove`](/ripple/reference/cli/#ripple-agent-remove). It is also abandoned when the operator rejects it while a hook holds it. An answer to it is refused, and the agent that did not cause the abandonment learns of it as [news](/ripple/learn/waiting-and-waking/#news). Its state says why:

```json
{ "state": "abandoned", "cause": "removed", "removed": "coordinator" }
```

A rejection has the [`cause`](/ripple/reference/tools/#inbox) `rejected`, and its asker learns of it as news, since its recipient never saw the question.

### Withdraw

To **Withdraw** a question is what its sender does when it no longer needs the answer. The builder calls [`withdraw`](/ripple/reference/tools/#withdraw) with the question's id, the question becomes abandoned with the cause `withdrawn`, and the coordinator stops owing it. Only the sender withdraws a question, and an answered question cannot be withdrawn.

## Next

[Retries and refusals](/ripple/learn/retries/) shows how an agent sends again safely when it cannot tell whether a message was stored, and what Ripple says when it will not do something.
