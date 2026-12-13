---
title: Orchestration patterns for AI coding agents
description: Coordinator and workers, fan-out and fan-in, pipelines, handoffs, ask and answer, review loops, routing and merge queues, and how each multi-agent pattern runs on Ripple's messages.
sidebar:
  order: 6
---

Teams that run several coding agents keep arriving at the same patterns, under different names: orchestrator and workers, fan-out and fan-in, review loops, handoffs. This guide names each pattern the way the community does, shows the messages that carry it in Ripple, and gives a short prompt for each role. Ripple carries the messages between agents in any harness. It does not launch agents, plan work or keep a task graph, so each section also says what is left to other tools.

Every pattern is built from the same parts: [agents](/ripple/learn/agents-and-addresses/#agent) with [roles](/ripple/learn/agents-and-addresses/#role), messages of each [kind](/ripple/learn/messages-and-kinds/#kind), [replies](/ripple/learn/conversations-and-replies/#reply) that keep a task in one [conversation](/ripple/learn/conversations-and-replies/#conversation), [questions](/ripple/learn/questions/#pending-question) settled by one [answer](/ripple/learn/messages-and-kinds/#answer), [waits](/ripple/learn/waiting-and-waking/#wait) for news, and messages [acknowledged](/ripple/learn/handling-messages/#acknowledge) once handled.

Before you split work across agents, weigh the cost. Anthropic recommends "finding the simplest solution possible, and only increasing complexity when needed" ([Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)), and reports that "most coding tasks involve fewer truly parallelizable tasks than research", with multi-agent systems using about 15 times the tokens of a chat ([How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)).

## Coordinator and workers

Also called orchestrator-workers, supervisor, lead and teammates, or hub and spoke. One agent breaks the work down, hands pieces out, answers questions and checks the results. Use it when you cannot list the subtasks in advance, such as a change whose files depend on what the first agent finds.

1. The coordinator sends each worker a `note`: a task it could do alone, its acceptance criteria, and a request for a `result`.
2. A worker that needs a decision replies to that note with a `question`. The coordinator replies with an `answer`, exactly once.
3. The worker replies with a `result`: the branch, the commits, and the test command with its outcome.
4. The coordinator calls [`wait`](/ripple/reference/tools/#wait) while it is blocked, checks each result's evidence, and acknowledges it, or replies with a `note` asking for changes in the same conversation.

```text
Coordinator: You are the agent "coordinator" in Ripple; your workers are "builder-1" and "builder-2". Send each its task as a note it could act on alone that asks for a result reply, then call wait again and again, answer every question with reply kind answer, and check each result's evidence before you acknowledge it.
Worker: You are the agent "builder-1" in Ripple and your coordinator is "coordinator". Do the work in the handover note in your inbox; reply to that note with a question for any decision you cannot take alone, and finish with a result reply that gives the branch, the commits and the test command with its outcome.
```

Left to other tools: starting the workers, their worktrees, and noticing a worker that stopped. The coordinator can be your own program instead of a harness session: see [Call the tools from your own code](/ripple/guides/call-the-tools-from-your-own-code/). Ripple's [real runs](/ripple/guides/connect-a-harness/#verified-harnesses) use this pattern.

## Fan-out and fan-in

Also called parallelization, scatter-gather or map-reduce. One lead sends the same kind of work to several workers, then combines their results, for example a review of one pull request from several angles.

1. The lead sends each worker its `note`. Since 0.3.0, when every worker gets the same note, one [`send`](/ripple/reference/tools/#send) with the workers' names in [`to`](/ripple/reference/tools/#send) gives each its own message and conversation, under one idempotency key. Different tasks still take one [`send`](/ripple/reference/tools/#send) each, each with its own key.
2. Each worker replies to its note with a `result`, and writes long findings to a file it names.
3. The lead calls [`wait`](/ripple/reference/tools/#wait) until it holds every result, then writes the synthesis itself.

```text
Lead: You are "lead" in Ripple. Send one note each to "review-security", "review-perf" and "review-tests" with the pull request, the single lens it must review and a request for a result reply; then wait until all three results are in and write one synthesis that names where the reviewers disagree.
Worker: You are "review-security" in Ripple and "lead" hands you work. Review only for security, write your findings with file and line to review/security.md, and reply to the lead's note with a result giving that path.
```

Left to other tools: starting the workers, a concurrency limit, and a barrier that notices a worker that never reports.

## Pipeline

Also called prompt chaining or sequential stages. Each stage works on the output of the one before, for example design, then implementation, then tests. Run it from a hub: the coordinator sends a `note` to each stage in turn, checks its `result`, and only then sends the next stage a `note` that points at that output. Every stage stays one conversation with the coordinator, and the coordinator's check is the gate between stages.

```text
Coordinator: You are "coordinator" in Ripple and run the stages "designer", "implementer" and "tester" in that order. Send the first stage a note; only after a stage's result passes your check, send the next stage a note pointing at that output.
Stage: You are "implementer" in Ripple. Do the stage that the coordinator's note describes, starting from the branch or files it points to, and reply with a result that points to your output; if the input is unusable, reply with a question instead of guessing.
```

Left to other tools: running commands between stages, and retries.

## Handoff

Also called handover or transfer of ownership. An agent passes its work to another one, or a new session takes over an agent's work after a restart. In Ripple an inbox belongs to the agent, not the session, so a restarted session finds the same open messages and pending questions. To hand work to another agent, send it one `note` a fresh session could act on alone, then stop working on it.

```text
Outgoing: You are "builder-1" in Ripple and are handing this work to "builder-2". Send it one note that a fresh session could act on alone (the branch, the current state, the next steps, the open questions), say whether you expect a result back, then stop working on it.
Restarted session: You are "builder-1" in Ripple and your session restarted. Call inbox, questions and conversations first, and handle every open message before anything else.
```

Ripple has no transfer of control inside one conversation, the kind some agent frameworks call a handoff: each agent keeps its own session.

## Ask and answer, and escalation

Also called ask and reply, decision gates or human in the loop. An agent that reaches a decision that is not its own asks, and goes on with what does not depend on the answer. In Ripple a [`question`](/ripple/reference/tools/#reply) is settled by exactly one `answer`. Its asker can [`withdraw`](/ripple/reference/tools/#withdraw) it, and it is abandoned if either agent is removed or, since 0.7.0, if the operator rejects it while a hook holds it ([abandoned question](/ripple/learn/questions/#abandoned-question)). To escalate, a middle agent that cannot answer asks the agent above it, then answers the original question itself. A person takes part through an agent that speaks for them.

```text
Asker: You are "builder-1" in Ripple. When a decision is not yours, reply to the handover note with a question that gives the options and your recommendation, keep working on what does not depend on it, and withdraw the question if it stops mattering.
Middle tier: You are "lead" in Ripple and "architect" is above you. Answer the questions you can; for one you cannot, send "architect" a question of your own, and when its answer arrives, reply with kind answer to the original question.
```

## Review loop

Also called evaluator-optimizer, reflection or verifier. One agent builds and another reviews until the work is approved. The whole loop is one conversation between two agents: the builder asks for a review with a `note`, the reviewer replies with a `result`, either approved or with findings, the builder replies with a `note` naming the fixed commit, and so on.

```text
Builder: You are "builder" in Ripple and "reviewer" reviews your work. When a change is ready, send reviewer a note with the branch, the commit and the acceptance criteria asking for a result; fix each finding, reply to the review with a note naming the new commit, and stop after an approval or three rounds.
Reviewer: You are "reviewer" in Ripple. For each review request, check the named commit against its acceptance criteria and reply with a result: "approved", or findings with file, line and why; in later rounds review only what changed since your last result.
```

Left to other tools: running the checks between rounds, and enforcing a round limit beyond the prompt.

## Routing

Also called triage or dispatch. One agent receives requests and passes each to the right specialist. The routing table lives in the triage agent's prompt: [`agents`](/ripple/reference/tools/#agents) lists names, status and, since 0.3.0, presence, but not skills, and since 0.7.0 only the agents in the caller's [reach](/ripple/learn/agents-and-addresses/#reach). A question settles only with its recipient, so when triage is asked something it cannot answer, it asks the specialist its own question and answers the original itself.

```text
Triage: You are "triage" in Ripple; your specialists are "backend", "frontend" and "infra". For each request in your inbox, send the right specialist a note with the request, the requester's name and the message id, and answer any question you owe yourself, after asking the specialist a question if you need to.
Specialist: You are "backend" in Ripple. Do the work "triage" hands you, send your result to the requester the note names, and reply to triage with a one-line note saying it went.
```

## Merge queue

Also called integrator. Builders hand finished branches to one agent that merges them in order. That agent's inbox is the queue: it lists messages oldest first, and each stays until it is acknowledged.

```text
Integrator: You are "integrator" in Ripple. Treat your inbox, oldest first, as the merge queue: for each ready-to-merge result, rebase, run the tests and merge, then reply with a result giving the merge commit, or with a note listing the conflicting files and the rebase you need.
Builder: You are "builder-1" in Ripple. When your branch is ready, send "integrator" a result with the branch, the head commit and the test command with its outcome; on a rework note, rebase, rerun the tests and reply with a new result.
```

Left to other tools: merging and CI, and a queue shared by several integrators.

## Patterns Ripple does not carry

- **A shared task list or task graph.** Ripple has no task records, dependencies or claiming, and a message has one recipient, so workers cannot claim from a pool. Keep the graph in the orchestrator's own task tool, in the issue tracker or in a file, and hand out each ready task as in [Coordinator and workers](#coordinator-and-workers). To see which conversations have a result, list [`conversations`](/ripple/reference/tools/#conversations): an entry's [`has_result`](/ripple/reference/tools/#conversations) is `true` once one of its messages is a `result`.
- **Group chat.** There is no channel, and no speaker selection among several agents.
- **Control transfer inside one conversation.** Each agent keeps its own session.

## Pass pointers, not payloads

Whatever the pattern, keep long output out of messages. Anthropic has subagents "store their work in external systems, then pass lightweight references back to the coordinator" ([How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)). In Ripple a message body holds up to 20,000 UTF-16 code units, the [`send` limit](/ripple/reference/tools/#send): write findings, diffs and logs to a file or a branch, and send its path.

## Sources

Read on 11 December 2026: Anthropic's [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) and [How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system); Claude Code's [agent teams](https://code.claude.com/docs/en/agent-teams); [Orca's orchestration docs](https://github.com/stablyai/orca/blob/a7e48f15635e76c74a1d5e7ea9e11e8bb564324e/docs/site/content/docs/cli/orchestration.mdx); Gas Town's [mail protocol](https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/mail-protocol.md); and [Agent Relay's docs](https://agentrelay.com/docs/markdown/introduction.md). The full research, with every pattern's sources, is in the repository's `docs/research/`.
