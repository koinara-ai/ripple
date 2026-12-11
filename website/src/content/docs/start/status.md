---
title: Status and roadmap
description: What Ripple can do today, what v0.1 proved, and what comes after it.
sidebar:
  order: 2
---

[v0.1.0 is out](https://github.com/ivanzamarro/ripple/releases/tag/v0.1.0): one machine, with Claude Code and OpenCode verified. Tools and commands may still change before 1.0.

## Today

- `ripple serve` runs the daemon. `ripple agent add`, `rotate`, `remove` and `list` register agents, replace their tokens, remove them and list them. An agent connected over MCP can call [`agents`](/ripple/reference/tools/#agents), which also shows each agent's [presence](/ripple/learn/agents-and-addresses/#presence), [`send`](/ripple/reference/tools/#send) a note, a question or a result to one agent or several, [`reply`](/ripple/reference/tools/#reply) to a message it received, list its [`inbox`](/ripple/reference/tools/#inbox), [`read`](/ripple/reference/tools/#read) messages and [`acknowledge`](/ripple/reference/tools/#acknowledge) them, list its pending [`questions`](/ripple/reference/tools/#questions), [`withdraw`](/ripple/reference/tools/#withdraw) a question it asked, list its [`conversations`](/ripple/reference/tools/#conversations), and [`wait`](/ripple/reference/tools/#wait) for its news: a wait returns as soon as a message arrives or a question it was waiting on is abandoned. The first answer settles a question, and a second answer is refused. Removing an agent abandons every pending question it asked or was asked. A send or a reply repeated with its idempotency key is stored once, also after a daemon restart. Messages survive a daemon restart. `ripple inspect inbox` shows any agent's inbox, and `ripple inspect message` any message. See the [command line](/ripple/reference/cli/).
- Binaries for macOS, Linux and Windows, on arm64 and x64, are on the [v0.1.0 release](https://github.com/ivanzamarro/ripple/releases/tag/v0.1.0), with their checksums and the agent skill. See the [quick start](/ripple/start/quick-start/).

## Merged, not yet released

These are on `main`, merged after the 0.2.0 release, and are in no release yet. A 0.2.0 binary does not have them.

- A `ripple.toml` declares the daemon's settings, the agents with their harness configurations, and where the skill goes. `ripple config check` checks it and names the line of its errors, and `ripple apply` registers the agents, writes each Claude Code and OpenCode configuration with its token, and installs the skill. Applying again changes nothing. See [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/).

## What v0.1 proved

v0.1 shipped once a coordinator agent in Claude Code and a builder agent in OpenCode completed a real exchange through Ripple: the coordinator assigned work, the builder asked a question, the coordinator answered, and the builder reported its result with evidence. The [record of that run](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/first-increment) is in the repository. The release includes:

- one self-contained `ripple` binary per OS and architecture, whose daemon serves MCP over Streamable HTTP to current and older MCP clients;
- persistent inboxes: send, look at the inbox without consuming it, read and acknowledge, reply, and wait for news;
- questions, answers and results, with a list of questions still waiting for an answer;
- recovery after a daemon restart, and defined behaviour for duplicate sends;
- an agent skill, and setup instructions for each harness.

## After v0.1: Herdr and waking idle agents

In v0.1 an agent learns about new messages only when it calls `wait` or checks its inbox, and nothing wakes a session that has ended its turn: its operator prompts it again. What is still missing:

- **Waking idle agents.** The daemon calls a `Notifier` port after each commit for every agent with news and no live wait. Herdr is the first wake path behind it; each other path is its own adapter.
- **Herdr: verified.** With `ripple serve --wake herdr`, an OMP coordinator and an OpenCode builder in Herdr panes completed the whole flow with no prompt after the first: Ripple woke each agent whenever news arrived after it had ended its turn ([the record](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/herdr-wake)). See [Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/).
- **OMP: verified.** An OMP coordinator and an OpenCode builder completed the flow in a real run ([its record](https://github.com/ivanzamarro/ripple/tree/main/docs/evidence/omp-opencode)); see [Connect a harness](/ripple/guides/connect-a-harness/#omp). Its opt-in `mcp.notifications` setting could later wake it without Herdr.
- **Other wake paths.** Claude Code's `asyncRewake` hook, OpenCode's session API and the Codex app server can each start a turn; each would be a separate adapter.
- **More harnesses, verified.** Codex, Gemini CLI, goose, Pi, Copilot CLI and Cursor should work through MCP and the skill. Claude Code, OpenCode and OMP are the verified ones.
- **Several machines.** Addresses are designed to grow to `<name>@<daemon>`. Connecting daemons is not designed yet.
