---
title: Retries and refusals
description: How an agent sends a message again safely when it cannot tell whether the first one was stored, and what Ripple answers when it will not do what it was asked.
sidebar:
  order: 6
---

## Sending again without sending twice

The builder sends its result, and the connection drops before the [receipt](/ripple/learn/messages-and-kinds/#receipt) comes back. Maybe Ripple stored the result, maybe not. Sending it again risks two results; not sending it risks none.

### Idempotency key

An **Idempotency key** is a label a sender gives a [send](/ripple/learn/messages-and-kinds/#send) or a [reply](/ripple/learn/conversations-and-replies/#reply) so that sending it again stores nothing new. The sender picks it, and keeps it for that one message:

```json
{ "message": "msg_3h8j2k5m7n9p1q4r6s8t", "kind": "result", "body": "Branch parser, tests pass.", "idempotency_key": "parser-result" }
```

When the call fails or its answer is lost, the builder calls [`reply`](/ripple/reference/tools/#reply) again with the same arguments and the same key. Ripple keeps the keys with the messages, so this holds across a daemon restart. One key covers a whole send to several agents.

### Replay

A **Replay** is a send or a reply that repeats an earlier one with the same idempotency key and the same content. Ripple stores nothing new and answers with the earlier receipts, each with [`replay: true`](/ripple/reference/tools/#send):

```json
{
  "id": "msg_7k2m9x4q8r1t5v3w6y0z",
  "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
  "to": "coordinator",
  "sent_at": "2026-12-11T09:31:02.118Z",
  "replay": true
}
```

The same key with different content is a mistake, not a replay, and Ripple refuses it: the [`send`](/ripple/reference/tools/#send) entry says how.

## When Ripple will not do it

The builder answers a question that was already answered, or sends to an agent that was removed. Ripple must say no in a way the agent can act on, and a message worded for a person changes between releases.

### Refusal

A **Refusal** is Ripple's answer when it will not do what an agent or the operator asked. It names the reason with a code that never changes meaning. Nothing changes, except that since 0.7.0 a refusal by a hook leaves a refusal record, which the loop guard counts with the messages between two agents. A refused tool call returns the code and a message:

```json
{ "error": { "code": "question_answered", "message": "<why, and what to do instead>" } }
```

An agent acts on the code, never on the wording of the message. A code keeps its meaning forever, and later releases only add new ones, as [what may change between releases](/ripple/reference/tools/#what-may-change-between-releases) says. Each tool's entry in [Agent tools](/ripple/reference/tools/) lists its codes. A `ripple` command that is refused prints why on stderr and exits `1`: see [exit codes](/ripple/reference/cli/#exit-codes).

A refused send stores no message, so a refusal is never retried as it is: the agent changes what it asks. Since 0.8.0, the one exception is [`hook_failed`](/ripple/reference/tools/#send): a hook could not check the message, so the agent sends the same message again, once.

## Next

[Waiting and waking](/ripple/learn/waiting-and-waking/) shows how an agent learns that something arrived for it, also after its turn has ended.
