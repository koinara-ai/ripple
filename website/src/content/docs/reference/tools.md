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

**Refusals:** `invalid_argument` when `cursor` is not shaped like a message id or is not a message you sent or received.
