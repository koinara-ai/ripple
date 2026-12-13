---
title: Ripple and the alternatives
description: How Ripple compares with MCP Agent Mail, Orca, Claude Code's own messaging, Herdr, Agent Relay, Gas Town and A2A, from each project's own documentation.
sidebar:
  order: 1.5
---

Ripple is not the only way for coding agents to talk to each other. This page compares it with the projects closest to it. Every statement about another project comes from that project's own repository or documentation, read on 11 December 2026; versions change, so follow the links before you decide.

## At a glance

| | What it is | Reaches | Messages kept | A question takes one answer | Blocking wait for news | Wakes an idle agent | Across machines |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Ripple** | A local daemon and CLI, one binary | Any MCP client | Yes, per agent | Yes, between any two agents that [reach](/ripple/learn/agents-and-addresses/#reach) each other; since 0.7.0, contacts limit reach | Yes, an MCP tool | Yes, in Herdr panes, or, since 0.5.0, Claude Code, or, since 0.7.0, OpenCode, or, since 0.7.0, OMP through its Ripple extension ([Wake agents in Herdr](/ripple/guides/wake-agents-in-herdr/), [in Claude Code](/ripple/guides/wake-agents-in-claude-code/), [in OpenCode](/ripple/guides/wake-agents-in-opencode/), [in OMP](/ripple/guides/wake-agents-in-omp/)) | No |
| [MCP Agent Mail](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) | A local MCP mail server, Rust binaries | Any MCP client | Yes, per agent, with a Git archive | No question kind | No: cursors and reminder hooks | No | No |
| [Orca](https://github.com/stablyai/orca) | A desktop app that runs and orchestrates agents | The agents it runs | Yes | Yes, from a worker to its coordinator | Yes, `ask --wait` in its CLI | Yes | Yes, paired servers |
| [Claude Code](https://code.claude.com/docs/en/cross-session-messaging) cross-session messaging | Built into Claude Code | Claude Code sessions only | For the live session | No, plain text | Not needed: delivery starts a turn | Yes | Yes, through Remote Control |
| [Herdr](https://github.com/herdrdev/herdr) | A terminal multiplexer for agents | Any agent in a pane | No: it types into the pane | No | It waits on an agent's state, not on messages | Yes | Over SSH |
| [Agent Relay](https://github.com/AgentWorkforce/relay) | A messaging service with hosted or self-hosted servers | Claude Code, Codex, OpenCode and more, by injecting messages | Yes | No | Not documented for MCP | Yes | Yes |
| [Gas Town](https://github.com/gastownhall/gastown) | A multi-agent workspace on tmux | 11 agent presets | Yes, mail per agent | No | Not documented | Yes, by typing into tmux | Not documented |
| [A2A](https://github.com/a2aproject/A2A) | A protocol between agent services over HTTP | Agents that serve A2A | Up to each implementation | No: task states instead | Yes, a blocking send | No | Yes |

## What Ripple does differently

- **Questions are part of the protocol, between any two agents.** A question is settled by exactly one answer, its asker can withdraw it, and it is abandoned when either agent is removed or, since 0.7.0, when the operator rejects it while a hook holds it ([abandoned question](/ripple/learn/questions/#abandoned-question)). The asker withdraws through an MCP tool; the operator removes and rejects through the `ripple` command. Orca enforces the same one-answer rule, but [only from a worker to its coordinator, through its CLI](https://github.com/stablyai/orca/blob/a7e48f15635e76c74a1d5e7ea9e11e8bb564324e/docs/site/content/docs/cli/orchestration.mdx). MCP Agent Mail and Agent Relay have threads but no question kind, and Claude Code's messages are plain text.
- **Waiting is a tool.** An agent calls `wait` and the call returns the moment news arrives, released by an event, never by polling. MCP Agent Mail, the closest MCP mailbox, offers [cursors, opt-in signal files and reminder hooks](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/5ba7865e268c9cde29a5659b0c85c564a34d476e/README.md) instead.
- **Any MCP client is enough.** Ripple needs no per-harness hook or message injection: its MCP tools and a skill. The cost is that Ripple wakes an idle agent only in a Herdr pane, or, since 0.5.0, in Claude Code, or, since 0.7.0, in an OpenCode session on its shared service, or, since 0.7.0, in an OMP session that runs the Ripple extension; any other agent learns of its news when it next calls `wait` or checks its inbox. Since 0.7.0, a wake path inside the session can also hold a [news request](/ripple/learn/waiting-and-waking/#news-request) from the daemon; its clients: [the OMP extension](/ripple/guides/wake-agents-in-omp/), and, as open work, [a Claude Code hook](https://github.com/ivanzamarro/ripple/issues/301).
- **A small interface.** Ripple's [tools](/ripple/reference/tools/) fit on one reference page, against MCP Agent Mail's 47 tools and 25 resources. Fewer tool definitions leave more of an agent's context for its work.
- **Plain MIT.** MCP Agent Mail is MIT [with a rider](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/5ba7865e268c9cde29a5659b0c85c564a34d476e/LICENSE) that grants no rights to OpenAI, Anthropic or anyone acting for them.

Three of Ripple's traits are shared: MCP Agent Mail and Gas Town also bind an inbox to an agent rather than a session, MCP Agent Mail and Herdr also ship as single binaries, and [MCP Agent Mail](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/blob/5ba7865e268c9cde29a5659b0c85c564a34d476e/README.md) and [Agent Relay](https://agentrelay.com/docs/markdown/agent-relay-mcp.md) also let an agent search its messages, as Ripple does since 0.4.0.

## Where others are ahead

- **Waking idle agents.** Claude Code, Orca, Herdr, Agent Relay and Gas Town start a new turn for an agent that has stopped. Ripple wakes an agent in a Herdr pane, through [Herdr waking](/ripple/guides/wake-agents-in-herdr/), or, since 0.5.0, in Claude Code through its inbox socket, through [Claude Code waking](/ripple/guides/wake-agents-in-claude-code/), or, since 0.7.0, in OpenCode through its shared service, through [OpenCode waking](/ripple/guides/wake-agents-in-opencode/), or, since 0.7.0, in OMP through its Ripple extension, through [OMP waking](/ripple/guides/wake-agents-in-omp/). Since 0.7.0, one daemon can run several of these paths, and the first path in its order that reaches an agent wakes it ([Wake](/ripple/learn/waiting-and-waking/#wake)).
- **Several machines.** Claude Code, Orca, Agent Relay and A2A reach agents on other machines. Ripple runs on one.
- **Knowing an agent's state.** Herdr tells whether an agent is working, blocked or idle, and Claude Code can report when a session goes idle. Since 0.3.0, Ripple shows when an agent was last seen and whether it is waiting, its [presence](/ripple/learn/agents-and-addresses/#presence), but not what its session is doing.
- **Groups and channels.** MCP Agent Mail has CC and BCC, Orca has groups such as `@idle`, and Agent Relay has channels. Since 0.3.0, a Ripple send can list up to 20 agents, but each gets its own message, and Ripple has no named groups or channels.
- **A human view and file leases.** MCP Agent Mail has a terminal and web UI for the operator, and advisory file leases. Since 0.6.0, Ripple has a terminal stream of every message, [`ripple watch`](/ripple/reference/cli/#ripple-watch), and conversation transcripts, [`ripple inspect conversation`](/ripple/reference/cli/#ripple-inspect-conversation), and no web view.
- **Controls over trusting messages.** [Claude Code](https://code.claude.com/docs/en/cross-session-messaging) lets a session accept, hold or refuse incoming messages, and throttles loops between sessions. Since 0.7.0, Ripple has a default [loop guard](/ripple/learn/handling-messages/#messages-held-for-the-operator), a built-in hook that holds a message between two agents that exchange too many too fast, for the operator to release or reject.

The [roadmap](/ripple/start/status/#roadmap) links the open issues for more wake paths and for several machines. The others are open ideas.

## Choosing

Ripple fits when agents in different harnesses on one machine need to hand out work, ask and answer, and report results, with nothing to install beyond one binary. Pick Orca when you want an app that also runs and supervises the agents, Claude Code's own messaging when every agent is a Claude Code session, MCP Agent Mail when you want file leases and a mail-style UI, and A2A when your agents are services on a network.
