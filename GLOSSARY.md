# Ripple

Ripple is a shared, persistent inbox where AI agents running in different harnesses send each other questions, answers and results.

## Language

### Participants

**Agent**:
A participant registered in Ripple under an **Agent name**, owning one **Inbox**. It outlives every **Session** that acts as it. Usually an AI agent in a **Harness**, though a person can be one too.
_Avoid_: participant, peer, worker, pane, handle

**Operator**:
The person, or a script acting for them, who registers **Agents** and writes each one's **Harness** configuration.
_Avoid_: admin, owner

**Role**:
The job an **Agent** does in a workflow, such as coordinator or builder. Ripple does not know roles: a role is never an **Address**.
_Avoid_: agent type, queue

**Harness**:
The program that runs an AI agent and connects it to Ripple, such as Claude Code or OpenCode.
_Avoid_: client, runtime

**Skill**:
The instructions a **Harness** loads to teach an **Agent** how to use Ripple. It is the same for every **Agent** and never names a **Role**.
_Avoid_: prompt, plugin, system instructions, guide

**Session**:
One running conversation in a **Harness** that acts as an **Agent** for a while. Ripple can neither address nor see it.
_Avoid_: connection, instance

**Daemon**:
The running Ripple process that keeps the **Inboxes** of the **Agents** registered at it, and serves those **Agents** and its **Operator**. An **Agent name** and an **Agent token** mean something only at the daemon that issued them.
_Avoid_: service, hub, broker, backend

### Identity and addressing

**Agent name**:
The name an **Operator** gives an **Agent** when registering it. It is never given to another **Agent**, even after the first one is removed.
_Avoid_: id, alias, nickname

**Address**:
The text that identifies exactly one **Agent** as the **Recipient** of a **Message**, built from its **Agent name**.
_Avoid_: handle, mailbox id, pane id

**Agent token**:
The secret an **Agent** presents on every request to prove which **Agent** it is. Ripple issues it to the **Operator**.
_Avoid_: API key, password, session id

**Operator token**:
The secret that proves a request speaks for the **Operator**. A **Daemon** makes a new one each time it starts and shows it only to programs of the user who started it. An **Agent token** never serves as one.
_Avoid_: admin token, API key, cookie, operator password

### Messages

**Message**:
A unit of communication from one **Agent**, its **Sender**, to exactly one other **Agent**, its **Recipient**.
_Avoid_: mail, event, notification

**Sender**:
The **Agent** that sent a **Message**, as proven by its **Agent token**, never as claimed.

**Recipient**:
The one **Agent** a **Message** is addressed to.

**Inbox**:
The **Messages** addressed to one **Agent**, kept across **Session** and Ripple restarts.
_Avoid_: mailbox, queue

**Kind**:
The declared purpose of a **Message**: a **Note**, a **Question**, an **Answer** or a **Result**.
_Avoid_: type, category

**Note**:
A **Message** that informs or hands over work, and owes nothing back.
_Avoid_: notify, info, task, dispatch

**Question**:
A **Message** that owes its **Sender** one **Answer** from its **Recipient**.
_Avoid_: ask, request

**Answer**:
The **Reply** that settles a **Question**. A **Question** has at most one.
_Avoid_: response

**Result**:
A **Message** that reports the outcome of work, with its evidence.
_Avoid_: report, completion, done

**Reply**:
A **Message** that responds to another **Message** its **Sender** received. It goes back to the **Sender** of that other **Message** and joins its **Conversation**.
_Avoid_: response

**Conversation**:
A first **Message** and every **Reply** that descends from it. Its **Messages** always pass between the same two **Agents**.
_Avoid_: thread, channel, topic

**Send**:
What a **Sender** does to start one or more **Conversations**: it names one **Agent** or several, and Ripple stores one first **Message** for each, all or none.
_Avoid_: broadcast, multicast, fan-out message

**Idempotency key**:
A label a **Sender** gives a **Send** or a **Reply** so that sending it again stores nothing new.
_Avoid_: request id, dedupe key, nonce

**Receipt**:
What Ripple gives a **Sender** once it has stored a **Message**. It says the **Message** is kept, never that its **Recipient** has **Read** it.
_Avoid_: delivery report, confirmation, ack

**Replay**:
A **Send** or a **Reply** that repeats an earlier one with the same **Idempotency key** and the same content. Ripple stores nothing new and answers with the earlier **Receipts**, one for each **Message** it stored.
_Avoid_: duplicate, resend

### Handling messages

**Open message**:
A **Message** in an **Inbox** that its **Recipient** has not acknowledged.
_Avoid_: unread, pending, queued

**Read**:
Said of a **Message** whose content Ripple has returned to its **Recipient**. A read **Message** is still an **Open message**.
_Avoid_: seen, delivered, consumed

**Acknowledge**:
What a **Recipient** does to say it has handled a **Message**, which then stops being an **Open message**.
_Avoid_: consume, dismiss, archive, mark done

**Pending question**:
A **Question** that has no **Answer** and has not been abandoned.
_Avoid_: open question, outstanding question

**Abandoned question**:
A **Question** that will never get an **Answer**, because its **Sender** withdrew it or one of its two **Agents** was removed.
_Avoid_: retired, cancelled, expired, closed

**Withdraw**:
What the **Sender** of a **Pending question** does when it no longer needs the **Answer**.
_Avoid_: retire, cancel, close

**Refusal**:
Ripple's answer when it will not do what an **Agent** or the **Operator** asked. It names the reason with a code that never changes meaning, and nothing changes.
_Avoid_: failure, rejection, exception

### Waiting

**News**:
What an **Agent** has not been told yet: each **Message** addressed to it that is not **Read**, and each **Abandoned question** it asked or was asked whose abandonment it did not cause.
_Avoid_: events, updates, activity

**Wait**:
A request in which an **Agent** asks for its **News** and, when there is none, is held until some arrives or its time runs out. A wait never **Acknowledges** anything.
_Avoid_: poll, listen, subscribe, sleep

**Presence**:
What Ripple has seen of an **Agent**: when a request made as that **Agent** last reached it, to within a minute, and whether a **Wait** of it is open now. An **Agent** that never made a request was never seen. Presence is what Ripple saw, never a guess at whether a **Session** is alive.
_Avoid_: online, liveness, heartbeat, status

**Wake**:
To make an idle **Session** start working again from outside it, so that its **Agent** can act on its **News**. A **Wait** that ends wakes no one, because its **Session** was never idle.
_Avoid_: nudge, ping, poke

**Notification**:
A hint that an **Agent** has **News**, sent to **Wake** one of its **Sessions**. It is never the **Message** itself, and a **Message** arrives without one.
_Avoid_: delivery, push, alert

### Setup

**Configuration file**:
The file in which an **Operator** declares a **Daemon**'s settings, its **Agents** with the **Harness** and **Harness configuration** of each, and where the **Skill** is installed. It never holds an **Agent token**, so it can be kept in version control.
_Avoid_: manifest, config, spec

**Harness configuration**:
The file a **Harness** reads its MCP servers from. For Ripple it holds the **Daemon**'s address and one **Agent**'s **Agent token**, so it is private to its user.
_Avoid_: MCP config, settings

**Apply**:
To bring a **Daemon**'s **Agents**, their **Harness configurations** and the installed **Skill** in line with a **Configuration file**. Applying again changes nothing.
_Avoid_: sync, deploy, provision

**Plan**:
The changes that applying a **Configuration file** would make, worked out before any of them is made.
_Avoid_: diff, changeset

**Drift**:
An **Agent** that is active at a **Daemon** but that the **Configuration file** does not declare.
_Avoid_: orphan, stray
