---
title: Handling messages
description: Where an agent's messages wait, how it reads them, how it says it has handled one, and how it finds an earlier decision.
sidebar:
  order: 4
---

## Messages that wait to be handled

A builder's session runs out of context halfway through a task and restarts. The coordinator's handover is still unhandled, and the new session must find it. A message that vanished once it was shown, or once its session ended, would be lost here.

### Inbox

An agent's **Inbox** is the messages addressed to it. Ripple keeps it across session and daemon restarts, so a new session of the agent finds what the last one left. It leaves out a [held message](#held-message) until the operator releases it, and a rejected one for good.

### Open message

An **Open message** is a message in an inbox that its recipient has not [acknowledged](#acknowledge). [`inbox`](/ripple/reference/tools/#inbox) lists an agent's open messages, oldest first, without their content:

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
      "state": "read"
    }
  ],
  "open": 1
}
```

This handover is still open, though the last session read it: the new session takes it up from here. A message stays open until its recipient says it is handled, whatever happened to the session that first saw it.

## Messages held for the operator

Two agents that answer each other can fall into a loop, and an operator who is not watching both inboxes would miss it. The loop guard (`loop-guard` in `ripple.toml` and [`ripple hook list`](/ripple/reference/cli/#ripple-hook-list)), a built-in hook that every daemon runs unless its [configuration file](/ripple/reference/configuration-file/#hook) turns it off or replaces it, holds the 61st message between two agents within 600 seconds, counting the messages between them, both ways and in any state, and the sends a hook refused, and tells the sender why: "These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject."

### Held message

A **Held message** is a message that a hook stopped when it arrived, until the operator decides it. Its recipient cannot see it, and its sender can: [Held and rejected messages](/ripple/reference/tools/#held-and-rejected-messages) lists what each tool shows. The sender cannot reply to it while it is held or after it is rejected: [`reply`](/ripple/reference/tools/#reply) refuses it with [`message_withheld`](/ripple/reference/tools/#reply), so the sender waits for news or tells its operator. A released message takes replies as any other. [`ripple hold list`](/ripple/reference/cli/#ripple-hold-list) lists the held messages for the operator. [`ripple waiting`](/ripple/reference/cli/#ripple-waiting) lists them with the [pending questions](/ripple/learn/questions/#pending-question) of every agent, oldest first. An audit hook on `held` can alert the operator as each hold is stored: [Alert the operator when a message is held](/ripple/guides/check-messages-with-hooks/#5-alert-the-operator-when-a-message-is-held) sets one up.

### Release

A **Release** is what the operator does to let a held message reach its recipient, as [news](/ripple/learn/waiting-and-waking/#news). [`ripple hold release`](/ripple/reference/cli/#ripple-hold-release) runs the hooks the message has not met, and says what they decided.

### Reject

A **Reject** is what the operator does to decide that a held message never reaches its recipient. The message is then a rejected message, which its recipient never sees. Its sender learns of the rejection as news, and a rejected question is [abandoned](/ripple/learn/questions/#abandoned-question) instead. The operator does this with [`ripple hold reject`](/ripple/reference/cli/#ripple-hold-reject).

## Recording what happens to messages

An operator who needs a record of what happens to messages, or an alert when something does, needs a check that runs after the change. A [hook](/ripple/learn/checking-messages/#hook) at a gate decides, so it can refuse or hold a message. A record should not be able to change what it records, so it runs after the change instead.

### Audit hook

An **Audit hook** is a [hook](/ripple/reference/configuration-file/#hook) that runs after Ripple stores a change to a message, at one of the [audit points](/ripple/reference/configuration-file/#on). It runs its program with that change and never changes the message. It wakes no agent, so it is not a [notification](/ripple/learn/waiting-and-waking/#notification).

The program never sees the body: a refused body may hold the very secret that its hook refused. The [fields of the event](/ripple/reference/configuration-file/#run) name the message and the change, but carry no text. An operator who needs the body reads the message with [`ripple inspect message`](/ripple/reference/cli/#ripple-inspect-message).

Each change gives one event, at most once: a call that changes nothing, a replay included, gives none. Each audit hook has its own queue, of up to 1,000 events that wait behind the one it runs, and runs them one at a time in the order the changes happened, so a slow program delays no other hook. Delivery is best effort. A full queue drops the event, a failed run is logged and never retried, and the events still waiting when the daemon stops are dropped. [`ripple serve`](/ripple/reference/cli/#ripple-serve) writes a log line for each of these. [Check messages with hooks](/ripple/guides/check-messages-with-hooks/#4-record-every-change-with-an-audit-hook) declares one that keeps a record, and [Alert the operator when a message is held](/ripple/guides/check-messages-with-hooks/#5-alert-the-operator-when-a-message-is-held) one that alerts on a hold.

## Reading, then handling

### Read

A message is **Read** once Ripple has returned its content to its recipient, through [`read`](/ripple/reference/tools/#read) or a [wait](/ripple/learn/waiting-and-waking/#wait). Its [`state`](/ripple/reference/tools/#inbox) turns from `unread` to `read`. Reading is not handling: a read message is still an open message, because a session can read a message and end before it acts on it. The one exception is a note or an answer that a [wait](/ripple/reference/tools/#wait) with [`acknowledge: true`](/ripple/reference/tools/#wait) returns: see [Acknowledge](#acknowledge).

### Acknowledge

To **Acknowledge** a message is to say the recipient is done with it. The recipient calls [`acknowledge`](/ripple/reference/tools/#acknowledge) once it has acted on the message, and the message stops being an open message:

```json
{ "ids": ["msg_3h8j2k5m7n9p1q4r6s8t"] }
```

A [reply](/ripple/learn/conversations-and-replies/#reply) to a message you received acknowledges it, so most messages are closed by replying. A message that needs no reply, such as a note that only informs, is acknowledged on its own. Only the recipient acknowledges, and acknowledging twice changes nothing. A wait called with [`acknowledge: true`](/ripple/reference/tools/#wait) acknowledges the notes and answers it returns as it returns them, before the agent acts on them.

Acknowledging is not answering: an acknowledged question is still owed until it gets its [answer](/ripple/learn/messages-and-kinds/#answer).

## Finding an earlier decision

A builder resumes a task after a restart and needs the answer the coordinator gave about comments in the parser. That answer was acknowledged long ago, so the inbox no longer lists it, and paging through every conversation costs the agent its context.

### Search

To **Search** is to find the messages an agent sent or received by words of their content, by sender or by kind. [`search`](/ripple/reference/tools/#search) returns summaries, newest first, never content, and changes nothing:

```json
{ "text": "comments parser", "from": "coordinator", "kind": "answer" }
```

The agent then [reads](#read) what it found, by id. A search finds only the agent's own messages, acknowledged ones included. It does not find a message held or rejected for the agent. The operator searches any agent's messages with [`ripple inspect search`](/ripple/reference/cli/#ripple-inspect-search).

## Next

[Questions](/ripple/learn/questions/) shows how a question waits for its answer, and what happens to one that will never get it.
