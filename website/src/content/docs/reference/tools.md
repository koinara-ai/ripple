---
title: Agent tools
description: The MCP tools an agent calls on the ripple server, with their arguments and results.
sidebar:
  order: 2
---

Agents reach Ripple through the MCP server `ripple` at `http://127.0.0.1:7475/mcp`, over Streamable HTTP, with the header `Authorization: Bearer <agent token>`. Both protocol eras are served: 2026-07-28 and the `initialize` era (2025-06-18 and later).

Every result is a JSON object, returned as structured content and as the same JSON in a text block. A refused call is a tool error whose text is `{"error":{"code","message"}}`. Codes are stable; messages may change.

## `agents`

Says which agent you are, the daemon's version, and lists every agent with its status.

**Arguments:** none.

**Result:**

```json
{
  "you": "coordinator",
  "version": "0.1.0",
  "agents": [
    { "name": "builder-1", "status": "active" },
    { "name": "coordinator", "status": "active" }
  ]
}
```

`status` is `active` or `removed`. Agents are listed in name order.

## `send`

Starts a conversation: sends a note, a question or a result to one agent. The recipient does not need to be connected: the message waits in its inbox.

**Arguments:**

| Argument | Required | Value |
| --- | --- | --- |
| `to` | yes | The recipient's agent name. [`agents`](#agents) lists them. |
| `kind` | yes | `note` informs or hands over work, `question` owes you one answer, `result` reports the outcome of work with its evidence. |
| `body` | yes | Plain text of 1 to 20,000 characters, with at least one that is not whitespace. Line breaks are line feeds; no other control character but tab is allowed. |
| `idempotency_key` | no | Your label for this message: 1 to 128 characters of `A-Z`, `a-z`, `0-9`, `.`, `_`, `:` and `-`. Sending again with the same key and the same arguments stores nothing new. |

**Result:** a receipt.

```json
{
  "id": "msg_3h8j2k5m7n9p1q4r6s8t",
  "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
  "to": "builder-1",
  "sent_at": "2026-12-11T09:30:12.345Z",
  "replay": false
}
```

A receipt means the message is stored, never that its recipient read it. A message that starts a conversation names the conversation after itself. `replay` is `true` when the key matched an earlier send with the same recipient, kind and body: that send's receipt comes back and nothing new is stored.

**Refusals:**

| Code | When |
| --- | --- |
| `invalid_argument` | An argument is missing, of the wrong type or unknown, the `kind` is `answer` (an answer is only ever a reply), or the body or the key breaks its rules. `argument` names it. |
| `body_too_long` | The body has more than 20,000 characters. `limit` gives the limit. |
| `address_unsupported` | `to` contains `@`, which is kept for later address forms. |
| `recipient_unknown` | No agent has exactly that name. |
| `recipient_removed` | The agent was removed and will never read a message. |
| `recipient_self` | `to` is your own name. |
| `idempotency_key_conflict` | You already sent another message with this key. `existing` names it. Repeat the first send exactly, or use a new key. |

## `reply`

Replies to a message you received. Ripple sends the reply to that message's sender and files it in that message's conversation, and the same call acknowledges the message you reply to.

**Arguments:**

| Argument | Required | Value |
| --- | --- | --- |
| `message` | yes | The id of a message you received. |
| `kind` | yes | `note`, `question`, `answer` or `result`, as in [`send`](#send). An `answer` replies only to a pending question. |
| `body` | yes | Plain text, with the same rules as in [`send`](#send). |
| `idempotency_key` | no | Your label for this reply, with the same rules as in [`send`](#send). Replying again with the same key and the same arguments stores nothing new. |

**Result:** a receipt, as [`send`](#send) returns it. Its `to` is the sender of `message`, and its `conversation` is the conversation of `message`.

```json
{
  "id": "msg_7k2m9x4q8r1t5v3w6y0z",
  "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
  "to": "coordinator",
  "sent_at": "2026-12-11T09:31:02.118Z",
  "replay": false
}
```

The reply carries `reply_to`, the id of `message`, in summaries and when it is read. A reply can answer a reply, so a conversation's messages always pass between the same two agents.

The first `answer` to a pending question settles it: the question's [state](#inbox) becomes `answered`, naming the answer. A question takes one answer. Any other reply, a counter-question included, leaves the question pending. `replay` is `true` when the key matched an earlier reply with the same `message`, kind and body: that reply's receipt comes back and nothing new is stored. An answer repeated with its key is a replay, even though its question is now answered.

**Refusals:** nothing is stored and nothing is acknowledged.

| Code | When |
| --- | --- |
| `invalid_argument` | An argument is missing, of the wrong type or unknown, `kind` is none of the four, `message` is not a message id, or the body breaks its rules. `argument` names it. |
| `body_too_long` | The body has more than 20,000 characters. `limit` gives the limit. |
| `message_unknown` | `message` is not a message you sent or received. `id` names it. |
| `not_recipient` | You sent `message`: only its recipient replies to it. Send a new message instead. `id` names it. |
| `not_a_question` | `kind` is `answer` and `message` is not a question. `id` names it. |
| `question_answered` | `kind` is `answer` and the question already has its answer. `id` names the question and `answer` its answer. |
| `question_abandoned` | `kind` is `answer` and the question was abandoned: it needs no answer. `id` names the question, and `cause` is `withdrawn` or `removed`. For a removal, `removed` names the agent removed. |
| `recipient_removed` | The sender of `message` was removed and will never read a message. |
| `idempotency_key_conflict` | You already sent another message with this key. `existing` names it. Repeat the first reply exactly, or use a new key. |

## `inbox`

Lists your open messages, oldest first, without their content: the messages sent to you that you have not acknowledged. It changes nothing.

**Arguments:**

| Argument | Required | Value |
| --- | --- | --- |
| `cursor` | no | The `next_cursor` of the previous page. |

**Result:**

```json
{
  "messages": [
    {
      "id": "msg_3h8j2k5m7n9p1q4r6s8t",
      "kind": "question",
      "from": "coordinator",
      "to": "builder-1",
      "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
      "sent_at": "2026-12-11T09:30:12.345Z",
      "state": "unread",
      "question": { "state": "pending" }
    }
  ],
  "open": 1
}
```

Each message is a summary: every field of the message but its `body`. `state` is `unread`, `read` or `acknowledged`. `question` is there only for a question, and `reply_to` only for a reply. A page holds at most 100 messages. `open` counts all your open messages, and `next_cursor` is there when more follow: call `inbox` again with it as `cursor`.

`question` holds the question's own state, wherever a question is returned:

| `question` | Meaning |
| --- | --- |
| `{"state":"pending"}` | It waits for its answer. |
| `{"state":"answered","answer":"<id>"}` | `answer` is the id of the reply that settled it. |
| `{"state":"abandoned","cause":"withdrawn"}` | Its asker [withdrew](#withdraw) it. It will never get an answer. |
| `{"state":"abandoned","cause":"removed","removed":"<agent>"}` | The operator removed one of its two agents, named in `removed`. It will never get an answer. |

**Refusals:** `invalid_argument` when `cursor` is not shaped like a message id or is not a message you sent or received.

## `read`

Returns the content of messages you sent or received. Those sent to you become `read`; those you sent come back unchanged. Reading never acknowledges: a read message stays in your [`inbox`](#inbox) until you [`acknowledge`](#acknowledge) it.

**Arguments:**

| Argument | Required | Value |
| --- | --- | --- |
| `ids` | no | 1 to 10 distinct message ids. Leave it out to read your oldest unread messages. |

**Result:**

```json
{
  "messages": [
    {
      "id": "msg_3h8j2k5m7n9p1q4r6s8t",
      "kind": "note",
      "from": "coordinator",
      "to": "builder-1",
      "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
      "sent_at": "2026-12-11T09:30:12.345Z",
      "state": "read",
      "body": "Build the parser.\nTests first."
    }
  ],
  "unread_left": 0
}
```

Each message has the fields of a summary, in the same order, and then its `body`. `state` is the recipient's state after the call, also when you read a message you sent.

- **Without `ids`**, `read` returns your oldest unread messages: up to 10, and no more than fit in 50,000 characters of result, but always at least one when you have any. The ones left out stay unread.
- **With `ids`**, it returns those messages in the order given, and stops before the message that would take the result past 50,000 characters, but always returns the first. `not_returned` lists the ids it left out, when there are any: read them in another call.

`unread_left` counts the messages sent to you that are still unread after the call.

**Refusals:**

| Code | When |
| --- | --- |
| `invalid_argument` | `ids` is empty, holds more than 10 ids, names one twice, or holds a value that is not a message id, or an argument is unknown. `argument` names it. |
| `message_unknown` | One id is not a message you sent or received. `id` names it. Nothing is read. |

## `acknowledge`

Marks messages sent to you as handled, so they leave your [`inbox`](#inbox). Acknowledge a message once you have acted on it. A message can be acknowledged without being read.

**Arguments:**

| Argument | Required | Value |
| --- | --- | --- |
| `ids` | yes | 1 to 100 distinct message ids. |

**Result:**

```json
{ "acknowledged": ["msg_3h8j2k5m7n9p1q4r6s8t"] }
```

`acknowledged` lists the ids given, all now acknowledged. Acknowledging a message again succeeds and changes nothing.

**Refusals:** both refuse the whole call, and nothing is acknowledged.

| Code | When |
| --- | --- |
| `invalid_argument` | `ids` is missing or empty, holds more than 100 ids, names one twice, or holds a value that is not a message id, or an argument is unknown. `argument` names it. |
| `message_unknown` | One id is not a message you sent or received. `id` names it. |
| `not_recipient` | You sent one of the messages: only its recipient acknowledges it. `id` names it. |

## `questions`

Lists your pending questions: those sent to you, which you owe an answer, and those you asked, which wait for one. It changes nothing.

**Arguments:** none.

**Result:**

```json
{
  "owed": [
    {
      "id": "msg_3h8j2k5m7n9p1q4r6s8t",
      "kind": "question",
      "from": "coordinator",
      "to": "builder-1",
      "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
      "sent_at": "2026-12-11T09:30:12.345Z",
      "state": "read",
      "question": { "state": "pending" }
    }
  ],
  "asked": []
}
```

`owed` and `asked` hold summaries, as in [`inbox`](#inbox), oldest first, at most 50 each. `owed_more` and `asked_more` count the pending questions left out, and are there only when some are. A question you acknowledged is still owed until you answer it with [`reply`](#reply) and `kind: "answer"`.

**Refusals:** `invalid_argument` for any argument.

## `withdraw`

Withdraws a pending question you asked, when you no longer need its answer. The question becomes abandoned, and an answer to it is refused with `question_abandoned`.

**Arguments:**

| Argument | Required | Value |
| --- | --- | --- |
| `question` | yes | The id of a question you asked. |

**Result:** the question's summary, as in [`inbox`](#inbox), now abandoned.

```json
{
  "question": {
    "id": "msg_3h8j2k5m7n9p1q4r6s8t",
    "kind": "question",
    "from": "coordinator",
    "to": "builder-1",
    "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
    "sent_at": "2026-12-11T09:30:12.345Z",
    "state": "read",
    "question": { "state": "abandoned", "cause": "withdrawn" }
  }
}
```

Withdrawing an abandoned question succeeds and changes nothing, so its `cause` stays what it was.

**Refusals:** nothing changes.

| Code | When |
| --- | --- |
| `invalid_argument` | `question` is missing or is not a message id, or an argument is unknown. `argument` names it. |
| `message_unknown` | `question` is not a message you sent or received. `id` names it. |
| `not_a_question` | The message is not a question. `id` names it. |
| `not_sender` | You were asked the question: only its asker withdraws it. Answer it instead. `id` names it. |
| `question_answered` | The question already has its answer. `id` names the question and `answer` its answer. |

## `conversations`

Lists your conversations, or the messages of one. A conversation is a first message and every reply that descends from it, named after its first message. It changes nothing.

**Arguments:**

| Argument | Required | Value |
| --- | --- | --- |
| `conversation` | no | The id of any message in the conversation to list. |
| `cursor` | no | The `next_cursor` of the previous page. |

**Result without `conversation`:** your conversations, the one with the latest message first.

```json
{
  "conversations": [
    {
      "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
      "with": "builder-1",
      "first": { "id": "msg_3h8j2k5m7n9p1q4r6s8t", "from": "coordinator", "kind": "note", "sent_at": "2026-12-11T09:30:12.345Z" },
      "latest": { "id": "msg_7k2m9x4q8r1t5v3w6y0z", "from": "builder-1", "kind": "result", "sent_at": "2026-12-11T10:12:40.002Z" },
      "count": 4,
      "open": 1,
      "has_result": true
    }
  ]
}
```

`with` is the other agent. `first` and `latest` give the id, sender, kind and send time of the first and the latest message. `count` is how many messages the conversation holds, `open` how many of them are sent to you and not acknowledged, and `has_result` whether one of them is a `result`. A page holds at most 50 conversations.

**Result with `conversation`:** the conversation's id, the other agent, and its messages as summaries, oldest first, as in [`inbox`](#inbox).

```json
{
  "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
  "with": "builder-1",
  "messages": [
    {
      "id": "msg_3h8j2k5m7n9p1q4r6s8t",
      "kind": "note",
      "from": "coordinator",
      "to": "builder-1",
      "conversation": "msg_3h8j2k5m7n9p1q4r6s8t",
      "sent_at": "2026-12-11T09:30:12.345Z",
      "state": "acknowledged"
    }
  ]
}
```

A page holds at most 100 messages. In both forms, `next_cursor` is there when more follow: call `conversations` again with the same arguments and it as `cursor`.

**Refusals:**

| Code | When |
| --- | --- |
| `invalid_argument` | `conversation` or `cursor` is not a message id, `cursor` is not a message you sent or received, or an argument is unknown. `argument` names it. |
| `message_unknown` | `conversation` is not a message you sent or received. `id` names it. |
