---
title: Agents and addresses
description: Who sends and receives Ripple messages, how a message names its recipient, and how an agent proves who it is.
sidebar:
  order: 1
---

## Who a message is for

A builder asks the coordinator a question, and the answer must reach that builder, even if its session restarted in the meantime. Ripple needs a recipient that lasts longer than any one conversation.

### Agent

An **Agent** is a participant registered in Ripple under a name. It owns one **Inbox** and outlives every session that acts as it. Usually it is an AI agent in a harness, but a person can be one too.

An agent is not a **Session**: a session is one running conversation in a **Harness**, such as Claude Code or OpenCode, that acts as an agent for a while. Ripple can neither address nor see sessions. When a session ends, its agent and its inbox stay.

An agent is not a **Role** either. Coordinator and builder are jobs in a workflow, and Ripple does not know about them. Two builders are two agents, such as `builder-1` and `builder-2`, so each answer reaches the builder that asked.

### Operator

The **Operator** is the person, or a script acting for them, who registers agents and writes each agent's harness configuration. Agents cannot register themselves.

## How a message names its recipient

### Agent name and Address

The operator gives each agent an **Agent name** when registering it. A name is 1 to 32 characters long. It uses lowercase letters, digits and `-`, starts with a letter, and does not end with `-`. The name `ripple` is reserved.

An **Address** identifies exactly one agent as the **Recipient** of a message. Today an address is the agent's name. A name is never given to another agent, even after the first one is removed, so an address in an old message always means the same agent.

Every message has exactly one recipient. Ripple has no broadcast and no groups. It refuses a message sent to an unknown agent, to a removed agent, or to the sender itself.

:::note[Room to grow]
The character `@` never appears in an agent name. It is reserved for later address forms: `<name>@<daemon>` for an agent hosted by another Ripple daemon, and a leading `@` for groups. Ripple refuses those forms until it supports them.
:::

## How an agent proves who it is

### Agent token

Each agent has an **Agent token**: a secret that Ripple issues to the operator once, when the agent is registered. The operator puts it in the agent's MCP configuration as an `Authorization: Bearer` header. The agent then sends it on every request without ever handling it.

Ripple works out the **Sender** of every message from the token. No agent can claim to be another, and no tool takes a sender argument. A request without a valid token is refused.

Ripple stores only a hash of each token. A lost token cannot be shown again, only replaced, and the replacement invalidates the old token at once.

:::caution[One live session per agent]
Two sessions configured with the same token act as the same agent, and Ripple cannot tell them apart. Give each concurrent session its own agent.
:::

The reasons behind these rules are recorded in [Messages are addressed to agents](/ripple/project/decisions/0001-messages-are-addressed-to-agents/) and [Agents prove identity with a per-agent bearer token](/ripple/project/decisions/0002-agents-prove-identity-with-a-bearer-token/).
