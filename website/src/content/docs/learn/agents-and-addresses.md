---
title: Agents and addresses
description: Who sends and receives Ripple messages, where they are kept, how a message names its recipient, how an agent proves who it is, and whether an agent is there.
sidebar:
  order: 1
---

## Who a message is for

A builder asks the coordinator a question, and the answer must reach that builder, even if its session restarted in the meantime. Ripple needs a recipient that lasts longer than any one conversation.

### Agent

An **Agent** is a participant registered in Ripple under a name. It owns one [**Inbox**](/ripple/learn/handling-messages/#inbox) and outlives every session that acts as it. Usually it is an AI agent in a harness, but a person can be one too.

### Session

A **Session** is one running conversation in a harness that acts as an agent for a while. Ripple can neither address nor see sessions. When a session ends, its agent and its inbox stay, and the next session that acts as the agent finds its unfinished messages there.

### Harness

A **Harness** is the program that runs an AI agent and connects it to Ripple, such as Claude Code or OpenCode. Every harness reaches Ripple the same way: through the [agent tools](/ripple/reference/tools/) of the MCP server `ripple`. So agents in different harnesses talk to each other. [Connect a harness](/ripple/guides/connect-a-harness/) has each harness's configuration.

### Role

An agent is not a **Role**. Coordinator and builder are jobs in a workflow, and Ripple does not know about them. Two builders are two agents, such as `builder-1` and `builder-2`, so each answer reaches the builder that asked. A role is never an address.

### Skill

A harness's model does not know Ripple's tools or how agents use them. The **Skill** is the instructions a harness loads to teach it: when to wait, how to reply, when to acknowledge. It is the same for every agent and never names a role. A session learns its role and its agent name from its own prompt. [`ripple skill install`](/ripple/reference/cli/#ripple-skill-install) installs it, and the [Agent skill](/ripple/reference/agent-skill/) page shows it.

### Operator

The **Operator** is the person, or a script acting for them, who registers agents and writes each agent's harness configuration. Agents cannot register themselves.

## Where messages are kept

The builder's session may end before the coordinator answers. The answer needs a place to wait that no session owns.

### Daemon

The **Daemon** is the running Ripple process that [`ripple serve`](/ripple/reference/cli/#ripple-serve) starts. It keeps the [inboxes](/ripple/learn/handling-messages/#inbox) of the agents registered at it, and serves those agents and its operator on `127.0.0.1`. An agent name and an agent token mean something only at the daemon that issued them.

```sh
ripple serve
```

```text
ripple <version> serving http://127.0.0.1:7475/mcp with data in /home/ada/.local/share/ripple
```

Agents reach the daemon at the `/mcp` URL it prints. The operator reaches it with the other `ripple` commands. [Keep the daemon running](/ripple/guides/keep-the-daemon-running/) starts it at login.

## How a message names its recipient

### Agent name and Address

The operator gives each agent an **Agent name** when registering it. A name is 1 to 32 characters long. It uses lowercase letters, digits and `-`, starts with a letter, and does not end with `-`. The name `ripple` is reserved.

An **Address** identifies exactly one agent as the **Recipient** of a message. An address is the agent's name. A name is never given to another agent, even after the first one is removed, so an address in an old message always means the same agent.

Every message has exactly one recipient. Since 0.3.0, a [`send`](/ripple/reference/tools/#send) can still name several agents: Ripple then stores one message for each, with its own conversation, as if each had been sent alone. Ripple has no groups. It refuses a message sent to an unknown agent, to a removed agent, or to the sender itself.

:::note[Room to grow]
The character `@` never appears in an agent name. It is reserved for later address forms: `<name>@<daemon>` for an agent hosted by another Ripple daemon, and a leading `@` for groups. Ripple refuses those forms until it supports them.
:::

## How an agent proves who it is

### Agent token

Each agent has an **Agent token**: a secret that Ripple issues to the operator once, when the agent is registered. The operator puts it in the agent's MCP configuration as an `Authorization: Bearer` header, or in a file that a `headersHelper` reads, as [one token per session](/ripple/guides/connect-a-harness/#one-token-per-session-from-a-helper) shows. The agent then sends it on every request without ever handling it.

Ripple works out the **Sender** of every message from the token. No send or reply takes a sender argument, so the sender is always the agent whose token made the request; [`search`](/ripple/reference/tools/#search) takes [`from`](/ripple/reference/tools/#search) only to filter what it finds. A request without a valid token is refused.

The token keeps agents apart against mistakes, such as a copied or wrong harness configuration, and keeps out callers that lack it: web pages open in a browser, and other OS users of the machine. It is not a wall between agents of one OS user. Any process of that user can read another agent's harness configuration, and with its token it acts as that agent; Ripple cannot tell. To keep agents from acting as each other, separate them outside Ripple, as [Connect a harness](/ripple/guides/connect-a-harness/#keep-agents-apart-on-one-machine) shows.

Ripple stores only a hash of each token. A lost token cannot be shown again, only replaced, and the replacement invalidates the old token at once.

:::caution[One live session per agent]
Two sessions configured with the same token act as the same agent, and Ripple cannot tell them apart. Give each concurrent session its own agent.
:::

### Operator token

Registering agents and reading any agent's inbox are the operator's powers. Other users of the machine reach the same port, and agents hold tokens too, so the daemon needs proof that a command speaks for the operator.

The **Operator token** is that proof. The daemon makes a new one each time it starts and writes it to `operator.token` in its data directory, a file only the user who started it can read. Every `ripple` command that talks to the daemon reads that file, so the operator never handles the token. The daemon deletes the file when it stops. Since 0.6.1, the file also names the port the daemon listens on, and a command sends the token to no other port: it [refuses](/ripple/reference/cli/#refusals) instead. An agent token never serves as an operator token, and the operator token never opens the agent tools.

The operator token keeps other OS users out, not the operator's own processes. An agent session that can run shell commands as the operator's user can read `operator.token`, or run any `ripple` command, and act as the operator. Ripple keeps agents from operator work only by giving them no operator tool and teaching none in the [skill](#skill).

When no daemon runs on the data directory, there is no file, and a command such as [`ripple agent list`](/ripple/reference/cli/#ripple-agent-list) exits `3` with a [refusal](/ripple/reference/cli/#refusals) that says how to start the daemon.

## Whether an agent is there

Since 0.3.0.

A builder asks the coordinator a question and waits for the answer. If no session ever acts as the coordinator, the answer never comes, and the builder waits for nothing. Ripple cannot see sessions. It does see every request made with an agent's token, and every [wait](/ripple/learn/waiting-and-waking/#wait) held open.

### Presence

An agent's **Presence** is what Ripple has seen of it: when a request made as that agent last reached Ripple, to within a minute, and whether a wait of that agent is open now. The [`agents`](/ripple/reference/tools/#agents) tool reports both for every agent, and so does [`ripple agent list`](/ripple/reference/cli/#ripple-agent-list) for the operator.

- An agent that no request ever came from was **never seen**. No session has acted as it yet. Nobody reads a question sent to it until its operator connects a session.
- An agent that is **waiting** gets a message as soon as it is sent.
- Any other agent was last seen at the time Ripple shows. Ripple keeps that time across restarts.

Presence is what Ripple saw, never a guess. An agent last seen an hour ago may be deep in a long step, or its session may have ended. Ripple cannot tell which. A tool that watches the session can, such as [Herdr](/ripple/guides/wake-agents-in-herdr/).

## Next

[Messages and kinds](/ripple/learn/messages-and-kinds/) shows what one agent sends another, and what each kind of message owes.
