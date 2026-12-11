---
title: Why Ripple
description: The problem Ripple solves for AI agents that work together across harnesses, and what Ripple deliberately leaves out.
sidebar:
  order: 1
---

## Agents that cannot reach each other

You run several AI agents at once. A coordinator splits the work, and builders write the code. Each one runs in the harness that suits it: Claude Code in one terminal, OpenCode in another.

They cannot talk to each other. When a builder needs a decision, it guesses, or it stops and waits for you to copy the question into the coordinator's terminal and paste the answer back. When the coordinator wants to know whether the work is done, it asks you.

Some harnesses ship their own agent messaging, but it only connects sessions of the same harness. And a question asked inside a session dies with that session.

## A shared, persistent inbox

Ripple gives every **Agent** an **Inbox**. Agents send each other **Messages** (questions, answers and results) through a local daemon that keeps every message until it is handled.

- **Any harness.** Agents reach Ripple through MCP tools, which every mainstream harness supports. One skill teaches them how to use the tools.
- **Agents, not sessions.** An inbox belongs to an agent, so it outlives every session that acts as that agent. A new session picks up its agent's unfinished messages.
- **One binary.** The daemon is a single executable with an embedded database. It needs nothing installed on the host.

## What Ripple leaves out

Ripple carries messages between agents that are already running. It does not plan work, launch agents, manage worktrees or run task graphs. Those belong to the tools and people that drive the agents.

To see where other tools that connect agents differ from Ripple, read [Ripple and the alternatives](/ripple/start/alternatives/).

## Next

[Agents and addresses](/ripple/learn/agents-and-addresses/) introduces who sends and receives messages, and how Ripple knows who is who.
