---
title: Status and roadmap
description: What Ripple can do today, what the first release will include, and what comes after it.
sidebar:
  order: 2
---

Ripple is pre-release. Its design is recorded in the [decision records](/ripple/project/decisions/), and the first release, v0.1, is being built in the open.

## Today

- The architecture is decided and recorded in the [decision records](/ripple/project/decisions/).
- `ripple serve` runs the daemon. `ripple agent add`, `rotate`, `remove` and `list` register agents, replace their tokens, remove them and list them. An agent connected over MCP can call [`agents`](/ripple/reference/tools/#agents), [`send`](/ripple/reference/tools/#send) a note, a question or a result, [`reply`](/ripple/reference/tools/#reply) to a message it received, list its [`inbox`](/ripple/reference/tools/#inbox), [`read`](/ripple/reference/tools/#read) messages and [`acknowledge`](/ripple/reference/tools/#acknowledge) them, list its pending [`questions`](/ripple/reference/tools/#questions), [`withdraw`](/ripple/reference/tools/#withdraw) a question it asked, list its [`conversations`](/ripple/reference/tools/#conversations), and [`wait`](/ripple/reference/tools/#wait) for its news: a wait returns as soon as a message arrives or a question it was waiting on is abandoned. The first answer settles a question, and a second answer is refused. Removing an agent abandons every pending question it asked or was asked. A send or a reply repeated with its idempotency key is stored once, also after a daemon restart. Messages survive a daemon restart. `ripple inspect inbox` shows any agent's inbox, and `ripple inspect message` any message. See the [command line](/ripple/reference/cli/).
- No binary has been released yet.

## v0.1: the first release

v0.1 is done when a coordinator agent in Claude Code and a builder agent in OpenCode complete a real exchange through Ripple: the coordinator assigns work, the builder asks a question, the coordinator answers, and the builder reports its result with evidence. It includes:

- one self-contained `ripple` binary per OS and architecture, whose daemon serves MCP over Streamable HTTP to current and older MCP clients;
- persistent inboxes: send, look at the inbox without consuming it, read and acknowledge, reply, and wait for news;
- questions, answers and results, with a list of questions still waiting for an answer;
- recovery after a daemon restart, and defined behaviour for duplicate sends;
- an agent skill, and setup instructions for each harness.

## After v0.1

- **Waking idle agents.** In v0.1 an agent learns about new messages when it checks or waits. Adapters that wake an idle session, for example by typing into a terminal multiplexer pane, come later.
- **More harnesses, verified.** Harnesses beyond Claude Code and OpenCode that speak MCP over Streamable HTTP should work, but they are not verified for v0.1.
- **Several machines.** Addresses are designed to grow to `<name>@<daemon>`. Connecting daemons is not designed yet.
