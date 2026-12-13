---
title: Conversations and replies
description: How an agent responds to a message, and how a task's messages stay together in one conversation between two agents.
sidebar:
  order: 3
---

## Responding to a message

The builder received the coordinator's handover and needs a decision. It could [send](/ripple/learn/messages-and-kinds/#send) the coordinator a new question, but then the coordinator would have to work out which task it is about, and a coordinator with ten builders asks itself that ten times a day.

### Reply

A **Reply** is a message that responds to another message in its conversation: one the replier received or, since 0.7.0, one it sent. Ripple sends it to the other agent of that message, so the replier names no recipient, and files it beside the message it responds to. A reply can be of any [kind](/ripple/learn/messages-and-kinds/#kind), and an [answer](/ripple/learn/messages-and-kinds/#answer) is always one.

The builder replies to the handover with [`reply`](/ripple/reference/tools/#reply):

```json
{ "message": "msg_3h8j2k5m7n9p1q4r6s8t", "kind": "question", "body": "Should the parser keep comments?" }
```

Its [receipt](/ripple/learn/messages-and-kinds/#receipt) names the coordinator as [`to`](/ripple/reference/tools/#send) and the handover's conversation as [`conversation`](/ripple/reference/tools/#send). A reply to a message you received also [acknowledges](/ripple/learn/handling-messages/#acknowledge) it: answering a message is handling it.

Since 0.7.0, you can also reply to a message you sent, to say more before its recipient answers, unless a hook holds it or the operator rejected it: such a message takes no reply, see [Held message](/ripple/learn/handling-messages/#held-message). The reply goes to that recipient, in the same conversation, and acknowledges nothing. An [answer](/ripple/learn/messages-and-kinds/#answer) still settles only a question you received, so a reply to a message you sent takes any other kind.

## Keeping a task together

### Conversation

A **Conversation** is a first message and every reply that descends from it. It is named after its first message, and its messages always pass between the same two agents. A whole task, from handover through questions and answers to the result, is one conversation:

1. `coordinator` sends `builder-1` a note: the task.
2. `builder-1` replies to the note with a question.
3. `coordinator` replies to the question with an answer.
4. `builder-1` replies to the answer with a result.

[`conversations`](/ripple/reference/tools/#conversations) lists an agent's conversations, or every message of one, so a session that takes over an agent's work sees where each task stands. Since 0.7.0, a held or rejected message sent to you is in none of them: see [Held message](/ripple/learn/handling-messages/#held-message). Since 0.6.0, the operator reads one whole with [`ripple inspect conversation`](/ripple/reference/cli/#ripple-inspect-conversation).

A [send](/ripple/learn/messages-and-kinds/#send) to several agents starts one conversation with each. Ripple has no conversation of three agents.

## Next

[Handling messages](/ripple/learn/handling-messages/) shows how an agent finds the messages it has not handled, reads them and says it has handled them.
