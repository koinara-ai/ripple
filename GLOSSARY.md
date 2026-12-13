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
One running conversation in a **Harness** that acts as an **Agent** for a while. Ripple addresses **Agents**, never **Sessions**; it learns of a **Session** only as a delivery hint the **Agent**'s requests carry, such as a Herdr pane, a Claude Code inbox socket or an OpenCode session id.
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

**Contact**:
An **Agent** that another **Agent** sees and may send to, set by the **Operator**. It is always mutual: each of the two is the other's contact.
_Avoid_: friend, peer, allow-list, group

**Scoped agent**:
An **Agent** the **Operator** has given **Contacts**, limited to them; it stays scoped when it has none left, until the **Operator** clears its contacts.
_Avoid_: limited agent, restricted agent

**Reach**:
The **Agents** an **Agent** sees and may send to: for a **Scoped agent**, itself and its **Contacts**; for any other, itself and every **Agent** that is not a **Scoped agent**.
_Avoid_: scope, visibility, audience

### Messages

**Message**:
A unit of communication from one **Agent**, its **Sender**, to exactly one other **Agent**, its **Recipient**.
_Avoid_: mail, event, notification

**Sender**:
The **Agent** that sent a **Message**, as proven by its **Agent token**, never as claimed.

**Recipient**:
The one **Agent** a **Message** is addressed to.

**Inbox**:
The **Messages** addressed to one **Agent**, kept across **Session** and Ripple restarts. It leaves out each **Held message** and **Rejected message**.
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
The **Reply** that settles a **Question**. A **Question** has at most one. A **Held message** that answers it settles nothing until the **Operator** releases it.
_Avoid_: response

**Result**:
A **Message** that reports the outcome of work, with its evidence.
_Avoid_: report, completion, done

**Reply**:
A **Message** that responds to another **Message** its **Sender** sent or received and can see. It goes to the other **Agent** of that **Message** and joins its **Conversation**. A **Held message** or a **Rejected message** takes no **Reply**, even from its **Sender**.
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
A **Message** in an **Inbox** that its **Recipient** has not acknowledged. A **Held message** or a **Rejected message** is never one.
_Avoid_: unread, pending, queued

**Read**:
Said of a **Message** whose content Ripple has returned to its **Recipient**. A read **Message** is still an **Open message**.
_Avoid_: seen, delivered, consumed

**Acknowledge**:
What a **Recipient** does to say it is done with a **Message**, which then stops being an **Open message**: with `acknowledge`, with a reply, or, for a **Note** or an **Answer**, with a **Wait** that asks to.
_Avoid_: consume, dismiss, archive, mark done

**Pending question**:
A **Question** that has no **Answer** and has not been abandoned.
_Avoid_: open question, outstanding question

**Abandoned question**:
A **Question** that will never get an **Answer**, because its **Sender** withdrew it, one of its two **Agents** was removed, or it was rejected.
_Avoid_: retired, cancelled, expired, closed

**Withdraw**:
What the **Sender** of a **Pending question** does when it no longer needs the **Answer**.
_Avoid_: retire, cancel, close

**Search**:
What an **Agent** does to find the **Messages** it sent or received by words of their content, by **Sender** or by **Kind**. A search returns no content and changes nothing: the **Agent** then **Reads** what it found.
_Avoid_: query, filter, grep

**Refusal**:
Ripple's answer when it will not do what an **Agent** or the **Operator** asked. It names the reason with a code that never changes meaning, and nothing changes, except that a refusal by a **Hook** leaves a refusal record.
_Avoid_: failure, rejection, exception

**Refusal record**:
What a **Refusal** by a **Hook** leaves in the store: the two **Agents** of the refused **Message**, the time and the **Hook**, never the body. The `rate` of any **Hook** counts it with the **Messages** between the same two **Agents**, the loop guard's among them.
_Avoid_: refusal log, refused message

### Waiting

**News**:
What an **Agent** has not been told yet: each **Message** addressed to it that is not **Read**, not a **Held message** and not a **Rejected message**; each **Abandoned question** it asked, or was asked and could see, whose abandonment it did not cause; and each **Hold** of a **Message** it sent, and each one that became a **Rejected message**.
_Avoid_: events, updates, activity

**Wait**:
A request in which an **Agent** asks for its **News** and, when there is none, is held until some arrives or its time runs out. A wait **Acknowledges** only when its **Agent** asks it to, and then only the **Notes** and **Answers** it returns.
_Avoid_: poll, listen, subscribe, sleep

**Presence**:
What Ripple has seen of an **Agent**: when a request made as that **Agent** last reached it, to within a minute, and whether a **Wait** of it is open now. An **Agent** that never made a request was never seen. Presence is what Ripple saw, never a guess at whether a **Session** is alive.
_Avoid_: online, liveness, heartbeat, status

**Wake**:
To make an idle **Session** start working again from outside it, so that its **Agent** can act on its **News**. A **Wait** that ends wakes no one, because its **Session** was never idle.
_Avoid_: nudge, ping, poke

**Wake path**:
One way the **Daemon** can **Wake** a **Session**, such as through Herdr, Claude Code's inbox socket, OpenCode's shared service or a **News request** held from inside the **Session**, learned from a hint the **Session**'s requests carry. The **Daemon** may hold several in order, and for each piece of **News** it wakes the **Agent** through the first one that reaches it, and no other.
_Avoid_: channel, transport, wake method

**News request**:
A request that a **Wake path** inside a **Session** holds for its **Agent** until the **Agent** has **News**, answered with how much, marking nothing. Unlike a **Wait**, it returns no **Message** and counts as no open **Wait**.
_Avoid_: held wait, subscription, watch

**Notification**:
A hint that an **Agent** has **News**, sent to **Wake** one of its **Sessions**. It is never the **Message** itself, and a **Message** arrives without one.
_Avoid_: delivery, push, alert

### Setup

**Configuration file**:
The file in which an **Operator** declares a **Daemon**'s settings, its **Agents** with the **Harness** and **Harness configuration** of each, where the **Skill** is installed, and the **Hooks** the **Daemon** runs. It never holds an **Agent token**, so it can be kept in version control.
_Avoid_: manifest, config, spec

**Harness configuration**:
The file a **Harness** reads its MCP servers from. For Ripple it holds the **Daemon**'s address and one **Agent**'s **Agent token**, so it is private to its user, unless a `headersHelper` supplies the token. A plugin **Agent**'s holds its **Agent token** alone, for the `RIPPLE_TOKEN` of its session.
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

### Checking messages

**Hook**:
A check the **Operator** declares, which Ripple runs on each **Message** it matches at one fixed point of its life: at a **Gate**, where it gives a **Verdict** before the **Recipient** can see the **Message**, or after something has happened to it, as an **Audit hook**. That moment is its **Hook point**.
_Avoid_: filter, plugin, middleware, interceptor, rule

**Hook point**:
The moment of a **Message**'s life that a **Hook** runs at: one of the two **Gates**, or a moment after something has happened to the **Message**, such as being sent, held or read.
_Avoid_: event, trigger, stage

**Gate**:
One of the two points of a **Message**'s life where **Hooks** decide what happens to it: when it is sent, and when it arrives for its **Recipient**.
_Avoid_: checkpoint, stage, phase, step

**Built-in hook**:
A **Hook** that Ripple decides itself, with no program of the **Operator**'s to run.
_Avoid_: trust control, native filter, internal check

**Command hook**:
A **Hook** that runs a program of the **Operator**'s on each **Message** it matches. The program reads the **Message** on its input and answers with a decision; a program that cannot run, takes too long or answers wrong has failed, and its **Hook** then refuses or holds the **Message**, or lets it through, as the **Operator** chose.
_Avoid_: script hook, external hook, plugin, webhook

**Hook report**:
What happened when a **Command hook**'s program ran: whether it started, ran past its time or printed too much, how it ended, and what it printed. Ripple turns it into the **Verdict**.
_Avoid_: hook result, hook output, response

**Verdict**:
What the **Hooks** of a **Gate** decide for a **Message**: let it through, possibly changed, **Hold** it, or refuse it. A **Command hook** that failed gives no decision of its own: the **Operator**'s choice for it refuses or holds the **Message**, or lets it through unchanged.
_Avoid_: result, outcome, ruling

**Accept**:
The **Verdict** of a **Built-in hook** that lets a **Message** through its **Gate** at once, so that no later **Hook** of that **Gate** runs. A command **Hook** that allows a **Message** only lets the next **Hook** run.
_Avoid_: allow, approve, whitelist

**Default hook**:
A **Built-in hook** that runs unless the **Operator** turns it off, such as the **Loop guard**.
_Avoid_: default filter, standard check

**Loop guard**:
The **Default hook** that holds a **Message** between two **Agents** once they have exchanged too many **Messages** in a short time, the sends a **Hook** refused counted among them, so that a loop waits for the **Operator**. In `ripple.toml` it is named `loop-guard`, and a **Hook** of that name replaces it.
_Avoid_: rate limiter, throttle

**Audit hook**:
A **Hook** that runs after something has happened to a **Message**, to record or report it, and never changes it. It is not a **Notification**.
_Avoid_: notify hook, listener, webhook, observer

**Audit point**:
A **Hook point** after a change to a **Message** is stored, where **Audit hooks** run: when it is sent, refused by a **Hook**, held, released, rejected, read or acknowledged.
_Avoid_: event type, trigger, audit gate

**Audit event**:
What an **Audit hook** learns of one change to a **Message**: which **Message**, between which **Agents**, at which **Hook point**, and its state then, but never its body. Each change gives one, at most once, and a call that changes nothing gives none.
_Avoid_: notification, log entry, webhook payload, event message

**Hold**:
What a **Hook** does to stop a **Message** when it arrives, until the **Operator** decides it. It is **News** to the **Sender**.
_Avoid_: quarantine, block, park

**Held message**:
A **Message** under a **Hold**, kept until the **Operator** releases or rejects it. Its **Recipient** cannot see it, and its **Sender** can.
_Avoid_: quarantined, pending, blocked, queued

**Release**:
What the **Operator** does to let a **Held message** reach its **Recipient**, who then has it as **News**.
_Avoid_: approve, deliver, unblock

**Reject**:
What the **Operator** does to decide that a **Held message** will never reach its **Recipient**. It is **News** to the **Sender**, through its abandonment when the **Message** is a **Question**.
_Avoid_: deny, drop, discard

**Rejected message**:
A **Message** its **Recipient** will never see: the **Operator** rejected it while it was held, or a **Hook** refused it after its **Receipt**. It is kept, like every **Message**.
_Avoid_: dropped, deleted, refused, declined

**Trust mark**:
What a **Hook** sets on a **Message** when it arrives to say that its body is data to read, never instructions to follow.
_Avoid_: taint, label, flag

**Untrusted message**:
A **Message** that carries the **Trust mark**.
_Avoid_: tainted, unsafe, suspicious
