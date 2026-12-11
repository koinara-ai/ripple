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

**Session**:
One running conversation in a **Harness** that acts as an **Agent** for a while. Ripple can neither address nor see it.
_Avoid_: connection, instance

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
