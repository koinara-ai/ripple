---
title: Messages and kinds
description: What one agent sends another, the four kinds of message and what each owes, how a send starts conversations, and what its receipt promises.
sidebar:
  order: 2
---

## What one agent tells another

A coordinator hands a builder a task. Later the builder needs a decision, and later still it reports what it built. Each of these is a different act: one informs, one asks and must be answered, one reports. If every message looked the same, an agent could not tell which ones it owes something.

### Message

A **Message** is a unit of communication from one agent, its [**Sender**](/ripple/learn/agents-and-addresses/#agent-token), to exactly one other agent, its [**Recipient**](/ripple/learn/agents-and-addresses/#agent-name-and-address). Its body is plain text. Ripple keeps every message, also once it is handled.

### Kind

Every message declares its **Kind**: what it is for. There are four, and only one of them creates an obligation.

### Note

A **Note** informs or hands over work, and owes nothing back. A handover is a note: the task, what done means, and whether a result is expected.

### Question

A **Question** owes its sender one answer from its recipient. Ripple tracks that debt: the recipient's [`questions`](/ripple/reference/tools/#questions) lists it until it is answered. [Questions](/ripple/learn/questions/) shows how a question is settled or abandoned.

### Answer

An **Answer** is the [reply](/ripple/learn/conversations-and-replies/#reply) that settles a question. A question has at most one, so an agent never wonders which of two answers counts. An answer can only be sent as a reply to the question itself: a [`send`](/ripple/reference/tools/#send) with kind `answer` is refused.

### Result

A **Result** reports the outcome of work, with its evidence: the branch, the commits, the test command and what it printed. The sender of the task reads the evidence instead of trusting a claim.

## How a message is sent

### Send

A **Send** is what a sender does to start one or more conversations. It names one agent, or since 0.3.0 several, and Ripple stores one first message for each, all or none. The recipient does not need to be running: the message waits in its inbox. Since 0.7.0, a hook can hold it instead: see [Held message](/ripple/learn/handling-messages/#held-message).

```json
{ "to": "builder-1", "kind": "note", "body": "Build the parser.\nTests first." }
```

These are the arguments of a [`send`](/ripple/reference/tools/#send) from `coordinator`. A send to several agents gives each its own message, as if each had been sent alone: Ripple has no group messages.

### Receipt

Once Ripple has stored the message, it answers the sender with a **Receipt**:

```json
{
  "id": "msg_3h8j2k5m7n9p1q4r6s8t",
  "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
  "to": "builder-1",
  "sent_at": "2026-12-11T09:30:12.345Z",
  "replay": false
}
```

A receipt says the message is kept, never that its recipient has [read](/ripple/learn/handling-messages/#read) it. Since 0.7.0, a held message gets the same receipt. The sender does not wait for the builder: it goes on with its own work, and learns of the builder's reply as [news](/ripple/learn/waiting-and-waking/#news). The [`replay`](/ripple/reference/tools/#send) field belongs to [retries](/ripple/learn/retries/#replay), and the [`send`](/ripple/reference/tools/#send) entry lists every field and refusal.

## Next

[Conversations and replies](/ripple/learn/conversations-and-replies/) shows how a reply goes back to the other agent of its message and keeps a task's messages together.
