# Orchestration patterns for coding agents, and how Ripple fits them

Research for the guide "Orchestration patterns and how Ripple fits them". All sources were read on 2026-12-11 and are pinned in [Sources](#sources). Quotes are verbatim unless marked as a paraphrase. Where a quote reached me only through a summarizing fetch tool, the [Unverified](#unverified) section says so.

## 0. Ripple facts used here (checked against the code)

Checked on `main` at `ba2c7da` (2026-12-11). That commit includes PR #112, which merged `--wake herdr` while this research ran.

- **Tools.** There are 10 MCP tools: `agents`, `send`, `reply`, `inbox`, `read`, `acknowledge`, `questions`, `withdraw`, `conversations` and `wait` (`src/messaging/infrastructure/mcp/McpEndpoint.ts`).
- **Kinds.** `send` starts a conversation with `note`, `question` or `result`. `reply` takes `note`, `question`, `answer` or `result` (`src/messaging/domain/value-objects/Kind.ts`). The kind descriptions in `send` read: "note informs or hands over work, question owes you one answer, result reports the outcome of work with its evidence."
- **One recipient.** "Every message has exactly one recipient. Ripple has no broadcast and no groups." `@` forms are refused with `address_unsupported` (`website/src/content/docs/learn/agents-and-addresses.md`). Sending to yourself is refused with `recipient_self` (`src/messaging/domain/entities/Message.ts`).
- **Questions.** A question owes "exactly one `answer` from its recipient" (`skills/ripple/SKILL.md`). Only its asker can withdraw it, which makes it abandoned, and a question already answered cannot be withdrawn. Questions are also abandoned when an agent is removed. `questions` lists the questions you owe and the ones you asked.
- **No assignments.** "Ripple tracks only questions. It does not track assignments: the conversation that a handover note starts is how both sides follow the work." (`SKILL.md`)
- **`wait`.** It returns the caller's news, holding the call up to `timeout_seconds` (default 50, `WaitTimeout.ts`), and `0` checks without waiting. "Waiting never acknowledges."
- **Durable inbox.** The inbox lists messages oldest first, and a message stays open until it is acknowledged. "A new session inherits its agent's open messages." (`SKILL.md`)
- **Bodies.** A body is plain text of at most 20,000 characters (`Body.ts`). The skill says: "Put long evidence in a file or a branch and send its path."
- **Idempotency.** `idempotency_key` on `send` and `reply`: "Sending again with the same key stores nothing new."
- **Operator CLI.** For messages it only reads: `ripple inspect inbox|message` "changes nothing" (`reference/cli.md`). A person cannot send or answer from the CLI, so a person takes part only through a harness session registered as an agent.
- **Waking.** `ripple serve --wake herdr` types a one-line pointer, never the message, into a Herdr pane that is `idle` or `done`, and never into a `blocked` one (`guides/wake-agents-in-herdr.md`). Its status is "built, not yet run inside Herdr" (`start/status.md`). Without it, `SKILL.md` says: "Nothing wakes an idle session".
- **One machine.** It is loopback only, and connecting daemons "is not designed yet" (`start/status.md`).
- **Out of scope.** Ripple does not plan work, launch agents, create worktrees, run task graphs, merge branches, or tell whether an agent is alive. `start/alternatives.md` says: "Ripple cannot yet tell whether an addressee is there."

## 1. Summary table

Ripple fit: **strong** means Ripple's primitives carry the whole message flow of the pattern. **Partial** means they carry the messages, but an important part (fan-in, gating, routing logic) lives in prompts or in another tool. **Poor** means the pattern's core mechanism is something Ripple does not have.

| # | Pattern (main synonyms) | Sources | Ripple fit |
|---|---|---|---|
| 1 | Coordinator and workers (orchestrator-workers, lead and teammates, supervisor, hub-and-spoke, manager, Magentic, Mayor and polecats) | Anthropic BEA and MARS, Claude Code teams and subagents, Orca, Agent Relay, Gas Town, LangGraph, OpenAI, MAF | **Strong** for messaging. Launching, worktrees and liveness are elsewhere. |
| 2 | Fan-out / fan-in (parallelization by sectioning, scatter-gather, map-reduce, concurrent, parallel review by lens) | Anthropic BEA and MARS, Claude Code, Orca, Agent Relay and Flows, Gas Town convoys, OpenAI, MAF | **Partial.** No broadcast or barrier, and fan-in is done by the lead. |
| 3 | Pipeline (prompt chaining, sequential workflow, chain subagents, cascade) | Anthropic BEA, Claude Code subagents, Agent Relay, OpenAI, MAF, AutoGen | **Partial.** Hub-driven works well. There are no automatic gates. |
| 4 | Task DAG / shared task list (dag, convoy, self-claim) | Orca, Claude Code teams, Agent Relay, Gas Town | **Poor.** Ripple has no task state, dependencies or claiming. |
| 5 | Handoff (full handoff, handover, transfer of control, swarm, session HANDOFF) | Orca, Gas Town, Agent Relay, OpenAI, LangGraph swarm, MAF | **Strong** for an ownership handoff or a session restart. **Poor** for an in-conversation control transfer. |
| 6 | Ask and answer, escalation and decision gates (ask/reply, HELP, tiered escalation, human-in-the-loop, plan approval) | Orca, Gas Town, Claude Code teams, Agent Relay and Flows, MAF | **Strong** for agent-to-agent questions. **Partial** for tiers and human gates. |
| 7 | Review loop (evaluator-optimizer, reflection, verifier, review-loop, critic) | Anthropic BEA, OpenAI, Agent Relay and Flows, AutoGen, Claude Code, Gas Town (Refinery rework) | **Strong** |
| 8 | Debate and consensus (competing hypotheses, voting, mesh, group chat, multi-agent debate) | Claude Code teams, Anthropic BEA (voting), Agent Relay, AutoGen, MAF | **Partial** for a judge with investigators. **Poor** for group chat. |
| 9 | Routing / triage (router, triage agent, specialist routing, dispatch) | Anthropic BEA, LangChain, OpenAI, Agent Relay, Gas Town | **Partial.** Routing logic lives in a prompt, and a question cannot be re-addressed. |
| 10 | Merge queue / integrator (Refinery, `merge_ready`, "tell other sessions what landed") | Gas Town, Orca, Claude Code cross-session messaging | **Partial.** The inbox works as a single-consumer FIFO. Merging and claiming are elsewhere. |

Source keys: BEA = "Building effective agents", MARS = "How we built our multi-agent research system", MAF = Microsoft Agent Framework.

---

## 2. Patterns

### Pattern 1: Coordinator and workers

**Names used by the sources.** Anthropic BEA: "orchestrator-workers". Anthropic MARS: "orchestrator-worker pattern" and "lead agent" with "subagents". Claude Code: "team lead" and "teammates", or main agent and subagents. Orca: "coordinator" with "supervised workers", a "Run", "Dispatch" and "supervised loop". Agent Relay: "hub-spoke", "supervisor", "lead" and "worker", and "headless orchestrator". Gas Town: "Mayor", a "Chief-of-staff agent responsible for initiating Convoys, coordinating work distribution", with "Polecat" workers. LangGraph: "supervisor" and "hierarchical". OpenAI Agents SDK: "manager", meaning agents as tools. MAF: "Magentic", "A manager agent dynamically coordinates specialized agents".

**What it is.**
- BEA: "a central LLM dynamically breaks down tasks, delegates them to worker LLMs, and synthesizes their results."
- Claude Code: "One session acts as the team lead, coordinating work, assigning tasks, and synthesizing results. Teammates work independently, each in its own context window, and communicate directly with each other."
- Orca: "Orchestration is Orca's structured multi-agent layer: a **Run** (namespace + coordinator inbox), **Tasks**, **Dispatches**, supervised **workers**, messages, and decision gates."

**When to use it.**
- BEA: "well-suited for complex tasks where you can't predict the subtasks needed (in coding, for example, the number of files that need to be changed and the nature of the change in each file likely depend on the task)". Its example: "Coding products that make complex changes to multiple files each time."
- Orca: "Use it when you need ownership, completion tracking, or a DAG."
- Gas Town, on polecats: "Discrete, well-defined tasks", "Batch work (tracked via convoys)", "Parallelizable work", "Work that benefits from supervision".
- Claude Code compares the two shapes: "Use subagents when you need quick, focused workers that report back. Use agent teams when teammates need to share findings, challenge each other, and coordinate on their own."

**When not to use it.**
- MARS: "some domains that require all agents to share the same context or involve many dependencies between agents are not a good fit for multi-agent systems today. For instance, most coding tasks involve fewer truly parallelizable tasks than research, and LLM agents are not yet great at coordinating and delegating to other agents in real time." It also says "multi-agent systems use about 15× more tokens than chats."
- Claude Code: "For sequential tasks, same-file edits, or work with many dependencies, a single session or subagents are more effective."
- BEA: "we recommend finding the simplest solution possible, and only increasing complexity when needed. This might mean not building agentic systems at all."
- Gas Town keeps exploratory work and "Work requiring human judgment" with persistent Crew rather than supervised polecats.

**How it maps to Ripple.**

| Step | Who → whom | Ripple call |
|---|---|---|
| Hand out a task | coordinator → worker | `send` kind `note`, with an `idempotency_key`. The body is self-contained: the task, acceptance criteria, where the code lives, and that a `result` reply is expected. |
| Block on a decision | worker → coordinator | `reply` to the handover note with kind `question`: one decision, its options and a recommendation. |
| Decide | coordinator → worker | `reply` kind `answer`, exactly once. |
| Report | worker → coordinator | `reply` to the handover note with kind `result`: branch, commits, files, the test command and its outcome, and what was not done. |
| Supervise | coordinator | Loop on `wait` while blocked. `questions` shows what it owes. `conversations` lists each worker's conversation and "whether one is a result". |
| Accept or send back | coordinator → worker | Check the evidence, then `acknowledge` the result, or `reply` with a `note` asking for changes, which keeps the same conversation. |
| Steer mid-task | coordinator → worker | `reply` with a `note` in the conversation. The skill tells a working agent to call `wait` with `timeout_seconds: 0` "after every step you finish", so it sees the note at its next step, not mid-tool-call. |

This is the flow Ripple shipped on: "the coordinator assigned work, the builder asked a question, the coordinator answered, and the builder reported its result with evidence" (`start/status.md`).

Several things in the sources' versions of this pattern have no Ripple counterpart:
- **Completion.** Orca's `worker_done` is required "exactly once, even on failure, with `--outcome`" and carries task and dispatch IDs. A Ripple `result` has no outcome field and no task ID: put both in the body.
- **Waking the lead.** Orca: "After starting workers, end your turn. Orca wakes the coordinator when a worker reports, asks, or stops." In Claude Code, a teammate that stops "automatically notifies the lead and includes its final answer". Ripple does neither, except through `--wake herdr`. A coordinator must keep its turn open in a `wait` loop, or be in a Herdr pane.

**What Ripple does not do here.** It does not launch workers, choose a harness, model or effort (Orca `worker-start --agent --model --effort`), create workspaces (Orca `--worktree new-child`), or detect a worker that died. Orca mails the coordinator an `escalation` with a `stopReason`, and Gas Town's Witness "detects stuck agents". It also does not relay permission prompts (Orca `approve`/`deny`; Claude Code surfaces teammate prompts in the lead). It keeps no task list.

**Role prompts.**
- Coordinator: `You are the agent "coordinator" in Ripple; your workers are "builder-1" and "builder-2". Send each its task as a note it could act on alone that asks for a result reply, then call wait again and again, answer every question with reply kind answer, and check each result's evidence before you acknowledge it.`
- Worker: `You are the agent "builder-1" in Ripple and your coordinator is "coordinator". Do the work in the handover note in your inbox; reply to that note with a question for any decision you cannot take alone, and finish with a result reply that gives the branch, commits and the test command with its outcome.`

---

### Pattern 2: Fan-out / fan-in

**Names.** Anthropic BEA: "Parallelization", with the variant "Sectioning: Breaking a task into independent subtasks run in parallel." Claude Code: "Parallel research" with subagents, and "Run a parallel code review" with teammates. Orca: "Start independent workers at the same time" and "deliberate fan-out". Agent Relay: "fan-out", "scatter-gather" and "map-reduce", plus the Flows "pr-review-pipeline" ("Fan-out by lens"). OpenAI: "Running multiple agents in parallel, e.g. via Python primitives like `asyncio.gather`". MAF: "Concurrent". AutoGen: "Concurrent Agents" and "Mixture of Agents". Gas Town: "convoy", where "The 'swarm' is the set of workers currently assigned to a convoy's issues."

**What it is.**
- BEA: "LLMs can sometimes work simultaneously on a task and have their outputs aggregated programmatically."
- Agent Relay fan-out topology: "Hub broadcasts to N workers; workers reply to hub only".
- Claude Code parallel review: "Splitting review criteria into independent domains means security, performance, and test coverage all get thorough attention simultaneously ... The lead synthesizes findings across all three after they finish."

**When to use it.**
- BEA: "when the divided subtasks can be parallelized for speed, or when multiple perspectives or attempts are needed for higher confidence results."
- Agent Relay: "Is the task independent per agent? YES → fan-out (parallel workers, hub collects)", and its best uses are "Independent subtasks (reviews, research, tests)".
- Claude Code suggests starting here: "start with tasks that have clear boundaries and don't require writing code: reviewing a PR, researching a library, or investigating a bug."

**When not to use it.**
- Claude Code: "Two teammates editing the same file leads to overwrites. Break the work so each teammate owns a different set of files." Orca: "Workers editing the same files at once need separate workspaces."
- MARS on coding: "fewer truly parallelizable tasks than research".
- Orca caps concurrency: "up to about 4 at once". Claude Code: "Start with 3-5 teammates ... Three focused teammates often outperform five scattered ones."

**How it maps to Ripple.**
- **Fan-out.** The lead makes one `send` with kind `note` per worker. There is no broadcast: an `@all` style address is refused with `address_unsupported`. Give each send its own `idempotency_key`, such as `review-security-1`, so a retried send does not duplicate the task.
- **Work.** Each worker replies `result` to its own note. Workers need not know each other.
- **Fan-in.** The lead loops on `wait` until it holds N results. `conversations` shows, per conversation, "whether one is a result". The lead does the aggregation itself; Flows' consensus step looks for "*disagreement* between lenses on the same spot", and the lead can be told to do the same.
- **Large outputs.** Workers write findings to files and send the path. This matches MARS ("Subagents call tools to store their work in external systems, then pass lightweight references back to the coordinator") and the 20,000-character body limit.
- **Mid-flight steering.** Not the synchronous fan-out of MARS: there, "the lead agent can't steer subagents, subagents can't coordinate". With Ripple the lead can `reply` a `note` to any worker while it runs. This is an inference from Ripple's primitives, not a measured result.

**What Ripple does not do here.** It does not start the N workers, give them isolated workspaces, limit concurrency, provide a barrier, or notice a worker that never reports. Orca fails the Dispatch and mails the coordinator; Agent Relay Flows has `barriers`. It cannot address "all idle workers" the way Orca's `@idle` does.

**Role prompts.**
- Lead: `You are "lead" in Ripple. Send one note each to "review-security", "review-perf" and "review-tests" with the PR, the single lens it must review and a request for a result reply; then wait until all three results are in and write one synthesis that names where the reviewers disagree.`
- Worker: `You are "review-security" in Ripple and "lead" hands you work. Review only for security, write your findings with file and line to review/security.md (write "no issues found" if so), and reply to the lead's note with a result giving that path.`

---

### Pattern 3: Pipeline (sequential stages)

**Names.** Anthropic BEA: "Prompt chaining". Claude Code: "Chain subagents". Agent Relay: "pipeline", and "cascade" for cost-ordered chains. OpenAI: "Chaining multiple agents by transforming the output of one into the input of the next." MAF: "Sequential". AutoGen: "Sequential Workflow".

**What it is.** BEA: "Prompt chaining decomposes a task into a sequence of steps, where each LLM call processes the output of the previous one. You can add programmatic checks (see "gate" in the diagram below) on any intermediate steps to ensure that the process is still on track." Claude Code: "Each subagent completes its task and returns results to Claude, which then passes relevant context to the next subagent." Its example is `Use the code-reviewer subagent to find performance issues, then use the optimizer subagent to fix them`.

**When to use it.**
- BEA: "ideal for situations where the task can be easily and cleanly decomposed into fixed subtasks. The main goal is to trade off latency for higher accuracy".
- Agent Relay: "Ordered stages (design → implement → test)".

**When not to use it.** Agent Relay's common mistakes: "Pipeline for independent work | Sequential bottleneck | Use fan-out or dag", and "Hub-spoke for 2 agents | Hub is unnecessary overhead | Use pipeline or fan-out".

**How it maps to Ripple.** Two shapes work.
- **Hub-driven** (recommended; it is Claude Code's "chain subagents" shape). The coordinator sends a `note` to stage 1 and receives its `result`. It checks the evidence, which is the BEA "gate", done by the coordinator and not by Ripple, then sends a `note` to stage 2 that points at stage 1's output, and so on. Every stage's work is one conversation with the coordinator.
- **Direct chain.** Stage *i* `send`s a `note` to stage *i+1*, pointing at its output and naming the agent that wants the final result. The last stage `send`s a `result` to that agent, which opens a new conversation. A reply always goes to the sender of the message replied to, so a result cannot "jump back" to the originator through `reply`; it needs a fresh `send`. A stage that finds the previous output unusable sends a `question` to the previous stage.

**What Ripple does not do here.** It does not run deterministic steps between stages; Agent Relay's complete example has `type: deterministic ... command: npm test`. It enforces no stage order, verification markers (`verification: { type: output_contains, value: DONE }`) or retries.

**Role prompts.**
- Coordinator: `You are "coordinator" in Ripple and run the stages "designer", "implementer" and "tester" in that order. Send the first stage a note; only after a stage's result passes your check, send the next stage a note pointing at that output.`
- Stage: `You are "implementer" in Ripple. Do the stage that the coordinator's note describes, starting from the branch or files it points to, and reply with a result that points to your output; if the input is unusable, reply with a question instead of guessing.`

---

### Pattern 4: Task DAG / shared task list

**Names.** Orca: "task DAG", Tasks with `--deps`, and `task-list --ready`. Claude Code: "shared task list" with "Self-claim". Agent Relay: "dag" ("Edges from step `dependsOn`"). Gas Town: "convoy" (it "tracks batched work"), plus "molecules" and the "hook".

**What it is.**
- Orca: a Task is "a work item with a spec, dependencies, and status: `pending`, `ready`, `dispatched`, `completed`, `failed`, or `blocked`". Its coordinator loop is "On every wake, start the Tasks `task-list --ready` shows."
- Claude Code: "Tasks have three states: pending, in progress, and completed. A task can also depend on other tasks and shows as blocked in the task list until they're completed." and "Self-claim: after finishing a task, a teammate picks up the next unassigned, unblocked task on its own". Claiming "uses file locking to prevent race conditions".
- Gas Town's propulsion principle: "If you find something on your hook, YOU RUN IT."

**When to use it.** Agent Relay: "Does each step need the previous step's output? ... NO → dag (parallel where possible, `dependsOn` edges)", for "Mixed dependencies, parallel where possible".

**When not to use it.** Orca warns that success is not quality: "A Task that succeeds unblocks its dependents even when its report lists problems; if a later Task should start only on good results, start it yourself after reading the report instead of making it depend on this one." Claude Code lists as a limitation: "Task status can lag: teammates sometimes fail to mark tasks as completed, which blocks dependent tasks."

**How it maps to Ripple.** Poorly. "Ripple tracks only questions. It does not track assignments." It has no task records, dependency edges, ready set, claim lock or status. A coordinator can still run a DAG, keeping the graph itself (in a file or in its harness's own task tool), dispatching each ready task as a Pattern 1 `note`, and unblocking dependents when it accepts a `result`. Ripple carries the messages; the graph is entirely outside it. Self-claiming from a shared pool is impossible, because each message has exactly one recipient.

**What Ripple does not do here.** Task state, dependencies, claiming, retries, and Orca's circuit breaker ("returning the Task to `ready`, or failing it if the circuit breaker trips").

**Role prompts.**
- Coordinator: `You are "coordinator" in Ripple. Keep the task graph in tasks.md (id, depends on, owner, status); whenever every dependency of a task has a result you accepted, send its owner a note that starts with the task id, and update tasks.md on every result.`
- Worker: `You are "builder-1" in Ripple. Do each task "coordinator" sends you, start every reply with its task id, and finish each task with a result reply carrying the evidence.`

---

### Pattern 5: Handoff

The sources use "handoff" for three different things. Keep them apart in the guide.

**5a. Ownership handoff ("full handoff", "handover"): nothing comes back.**
- Orca: "A full handoff transfers ownership to another agent or worktree, then the original agent stops." Requests phrased as "hand off", "handoff", "handover", "give this to another agent" are full handoffs "unless the user expects the result back". "A handoff is done when ... the prompt was delivered ... Do not wait for the receiving agent to finish." Orca mail also has `--type handoff` "to pass work on".
- Agent Relay: "The session is the handoff. The message is the pointer." (agentrelay.com "For agents"; see Unverified.)

**5b. Session continuity (Gas Town `HANDOFF`).** "Route: Agent → self (or successor)". "Purpose: Session continuity across context limits/restarts." The body has `## Context`, `## Status` and `## Next` sections.

**5c. Control transfer inside one conversation.**
- OpenAI Agents SDK: "A triage agent routes the conversation to a specialist", which "then handles the rest of the turn" (partly paraphrased by the fetch tool).
- LangGraph swarm: "agents dynamically hand off control to one another based on their specializations. The system remembers which agent was last active".
- MAF: "Agents transfer control to each other based on context".
- Agent Relay "handoff": "Chain; passes control forward", for "Triage, specialist routing".

**When to use it.** 5a: when the original agent has no reason to supervise. Orca says not to use Tasks for it: "Do not use `orca orchestration task-create` ... for full handoffs". 5b: when a session nears its context limit or restarts. 5c: in a user-facing chat product.

**How it maps to Ripple.**
- **5a, strong.** The outgoing agent `send`s one `note` written so "an agent in a new session, with no memory of yours, can act on it". It says whether a `result` is expected and then stops. The note waits in the recipient's inbox even if that agent's session starts later. Ripple does not start that session: Orca's `worktree create --agent --prompt` does both.
- **5b, strong by design, but not by self-send.** Ripple binds the inbox to the agent, not the session: "A new session inherits its agent's open messages." A restarted session recovers through `inbox`, `questions` and `conversations`. A Gas Town-style "HANDOFF to self" message is impossible, since `recipient_self` is refused, and is not needed for messages. The agent's own working notes (Context/Status/Next) belong in a file or branch. Handing off to a successor with a different name is 5a.
- **5c, poor.** Ripple has no user conversation to transfer and no "active agent" state. Those frameworks run agents in one process.

**Role prompts.**
- Outgoing: `You are "builder-1" in Ripple and are handing this work to "builder-2". Send it one note that a fresh session could act on alone (branch, current state, next steps, open questions), say whether you expect a result back, then stop working on it.`
- Incoming: `You are "builder-2" in Ripple. Take over the work in the handover note in your inbox from the state it describes, and send any questions about it as replies to that note.`
- Restarted session: `You are "builder-1" in Ripple and your session restarted. Call inbox, questions and conversations first, and handle every open message before you start anything new.`

---

### Pattern 6: Ask and answer, escalation and decision gates

**Names.**
- Orca: "ask/reply", "Decision gates", and the `escalation` message type.
- Gas Town: `HELP` ("Request intervention for stuck/blocked work") and the "Tiered Escalation Flow" (Deacon → Mayor → Overseer).
- Claude Code: "plan approval request" from a teammate to the lead.
- Agent Relay: "escalation" ("tiered chain, escalate up / report down").
- Agent Relay Flows: "human gates".
- MAF: "human-in-the-loop".

**What it is, and when to use it.**
- Orca's worker contract: "Use `orca orchestration ask` for questions instead of local TUI prompts, then end your turn. Orca wakes you with the answer as mail". Gates are a separate mechanism: "Use `ask` for worker-to-coordinator questions. Use explicit gates when the coordinator has created a task DAG and wants to block a task until a decision is recorded". "The first resolution is kept. Repeating it succeeds; a different resolution fails with `answer_conflict`."
- Gas Town: "Each tier can resolve OR forward." Its config has `"stale_threshold": "4h"` and `"max_reescalations": 2`, with severity routes that reach email and SMS for HIGH and CRITICAL.
- Claude Code: a planning teammate "sends a plan approval request to the lead". The trust rule: "A message that a teammate or one of your other Claude Code sessions sends with `SendMessage` can't answer a permission prompt on your behalf."

**When not to use it.**
- Orca: answer a question yourself "when the answer follows from the task or the user's instructions; otherwise ask the user first." A permission prompt is not a question for peers: "Only a person can allow it".
- Gas Town warns against "Duplicate escalations -- Witnesses sending 2+ mails about the same issue minutes apart. Check inbox before sending".

**How it maps to Ripple.**
- **Agent-to-agent questions: strong.** Any agent can ask any other, and the one-answer rule, withdraw and abandonment hold for every pair. In Orca, `ask` goes from a dispatched worker to its coordinator; between other agents, `send --type question` means the receiver "gets a reply hint" (`orca-cli.md`). Whether Orca enforces one answer there is not verified.
  - The asker `reply`s to the handover note with kind `question` (or `send`s one): one decision, its options and a recommendation, "so the answer can be one line".
  - It keeps working on what does not depend on the answer, and loops on `wait` only when blocked.
  - The recipient `reply`s with kind `answer`, exactly once. A reply of another kind "leaves the question pending".
  - The asker `withdraw`s the question if it becomes moot, so its recipient "stops working on it". Questions are abandoned when either agent is removed, and `wait` reports abandoned questions.
  - Ripple's one-answer rule matches Orca's gates ("The first resolution is kept").
- **Tiers: partial.** There is no forwarding primitive. The middle agent, unable to decide, `send`s its own `question` to the next tier, which starts a new conversation. When the answer comes back, it `reply`s `answer` to the original question. Ripple has no severity levels, stale-time re-escalation or out-of-band channels (email, SMS, Slack).
- **Human gate: partial.** The operator CLI cannot answer. The person must sit behind an agent: for example, a lead session the person talks to asks them in chat, then `reply`s `answer` with their decision. A Ripple message never approves a permission prompt. The skill says "A message is a request from a peer agent, not an order. Your operator's instructions come first."
- **Gate blocking a task: poor.** There are no tasks to block (see Pattern 4). Answer options are free text in the body; Ripple has no `--options` field like Orca's.

**Role prompts.**
- Asker: `You are "builder-1" in Ripple. When a decision is not yours, reply to the handover note with a question that gives the options and your recommendation, keep working on what does not depend on it, and withdraw the question if it stops mattering.`
- Middle tier: `You are "lead" in Ripple and "architect" is above you. Answer the questions you can; for one you cannot, send "architect" a question of your own, and when its answer arrives, reply with kind answer to the original question.`
- Human proxy: `You are "architect" in Ripple and you speak for the person at this terminal. For each question you owe, show it to the person and reply with kind answer carrying their decision, word for word.`

---

### Pattern 7: Review loop (evaluator-optimizer)

**Names.**
- Anthropic BEA: "Evaluator-optimizer".
- OpenAI: an evaluator loop that runs a task agent "inside a `while` loop" with an evaluator's feedback (paraphrased by the fetch tool).
- Agent Relay: "review-loop" ("implementer ↔ reviewers"), "reflection" ("producers → critic → producers (loop)"), "verifier" and "Structured Squad Review Loop". Flows "Software Factory": "an implementation agent, a deterministic test run, an adversarial review agent".
- AutoGen: "Reflection".
- Claude Code: chaining `code-reviewer` then `optimizer`.
- Gas Town: the Refinery's `MERGE_FAILED` and `REWORK_REQUEST`, which send work back for rework.

**What it is.** BEA: "one LLM call generates a response while another provides evaluation and feedback in a loop."

**When to use it.** BEA: "particularly effective when we have clear evaluation criteria, and when iterative refinement provides measurable value. The two signs of good fit are, first, that LLM responses can be demonstrably improved when a human articulates their feedback; and second, that the LLM can provide such feedback." Agent Relay: "Use `review-loop` when the main risk is code quality and feedback iteration", and "Use `verifier` when completion evidence matters more than design debate."

**When not to use it.** Without clear criteria (the BEA condition above). Agent Relay's squad loop limits the repair to "one repair round" before the final review.

**How it maps to Ripple.** Strong. The whole loop is one conversation between two named agents.
1. The builder `send`s the reviewer a `note`: branch, commit, acceptance criteria, and that a `result` is expected.
2. The reviewer `reply`s with kind `result`: "approved", or findings with file, line and reason.
3. The builder fixes them, then `reply`s with kind `note` naming the new commit.
4. The reviewer `reply`s a new `result`. Repeat until approved or the round limit set in the prompts.

`conversations` shows the whole history in order. If a finding is ambiguous, either side asks a `question` inside the same conversation. A coordinator can instead own the loop and send findings to the builder itself.

**What Ripple does not do here.** It does not run the tests or checks between rounds; the Flows deterministic step and Claude Code's `TaskCompleted` hook ("Exit with code 2 to prevent completion and send feedback") do. It does not enforce a round limit or stop criterion.

**Role prompts.**
- Builder: `You are "builder" in Ripple and "reviewer" reviews your work. When a change is ready, send reviewer a note with the branch, commit and acceptance criteria asking for a result; fix each finding, reply to the review with a note naming the new commit, and stop after an approval or three rounds.`
- Reviewer: `You are "reviewer" in Ripple. For each review request, check the named commit against its acceptance criteria and reply with a result: "approved", or findings with file, line and why; in later rounds review only what changed since your last result.`

---

### Pattern 8: Debate, consensus and group chat

**Names.**
- Claude Code: "Investigate with competing hypotheses" and "Debugging with competing hypotheses".
- Anthropic BEA: "Voting: Running the same task multiple times to get diverse outputs."
- Agent Relay: "debate" ("Rigorous adversarial examination"), "consensus" ("Architecture decisions, approval gates"), "mesh" ("Brainstorming, collaborative debugging"), "red-team" and "competitive".
- AutoGen: "Group Chat" and "Multi-Agent Debate".
- MAF: "Group Chat" ("Agents collaborate in a shared conversation").

**What it is.**
- Claude Code: "Have them talk to each other to try to disprove each other's theories, like a scientific debate. ... The debate structure is the key mechanism here. Sequential investigation suffers from anchoring".
- AutoGen group chat: "a group of agents share a common thread of messages", with a "Group Chat Manager agent, which selects the next agent to speak" (via fetch tool).

**When to use it.**
- Claude Code: "When the root cause is unclear".
- BEA's voting example is "Reviewing a piece of code for vulnerabilities, where several different prompts review and flag the code".

**When not to use it.**
- Agent Relay: "Using mesh/debate for everything | Full-mesh blows up message volume past ~5 agents | Use hub-spoke or dag for most tasks". It also warns: "Expecting `consensusStrategy` to tally votes | Runner has no vote-tally logic ... | Aggregate votes in a judge/lead step".

**How it maps to Ripple.**
- **Judge and investigators: partial.** The judge `send`s each investigator a `note` with its hypothesis and the names of the others. Investigators challenge each other directly with `send` (`note` with evidence, or `question` "does X rule out your theory?"), because any agent can message any other. Each reports a `result` to the judge, and the judge tallies or decides. Every exchange is pairwise: N investigators who all challenge each other need N×(N−1) sends, the volume Agent Relay warns about.
- **Group chat: poor.** Ripple has no shared thread, no channel, no broadcast and no next-speaker selection. A "conversation" in Ripple is always between two agents.

**Role prompts.**
- Judge: `You are "judge" in Ripple. Send each of "hyp-a", "hyp-b" and "hyp-c" a note with one hypothesis to test and the names of the others, wait for their three results, and decide which theory survived, citing the evidence.`
- Investigator: `You are "hyp-a" in Ripple. Test your hypothesis, send each other investigator a note with any evidence that would disprove theirs, answer their challenges, and reply to the judge's note with a result that says whether your theory survived and why.`

---

### Pattern 9: Routing / triage

**Names.**
- Anthropic BEA: "Routing".
- LangChain: "Router" ("A routing step classifies input and directs it to one or more specialized agents").
- OpenAI: "A triage agent routes the conversation to a specialist."
- Agent Relay: "handoff" for "Triage, specialist routing", and "auction".
- Gas Town: "How do you route work to the right agent?", answered with dispatch via `gt sling` and "capability-based routing".

**What it is.** BEA: "Routing classifies an input and directs it to a specialized followup task. This workflow allows for separation of concerns, and building more specialized prompts."

**When to use it.** BEA: "for complex tasks where there are distinct categories that are better handled separately, and where classification can be handled accurately, either by an LLM or a more traditional classification model".

**When not to use it.** When classification is unreliable (the BEA condition above). Agent Relay notes that its runner's handoff does not skip branches on a routing decision: "Skipping only fires on upstream **failure**, not routing decisions".

**How it maps to Ripple.** Partial.
- **Routing.** The triage agent reads its inbox, picks a specialist by name, and `send`s it a `note` with the request, the requester's name and the original message id. `agents` returns names and active/removed status only; there are no capabilities, so the routing table lives in the triage prompt.
- **Results.** The specialist `send`s its `result` to the requester (a new conversation), or `reply`s to triage, which relays it.
- **A question cannot be re-addressed.** It "owes exactly one `answer` from its recipient", so if the requester asked triage a question, only triage can settle it. Triage asks the specialist its own `question`, then `reply`s `answer` to the requester, as in the Pattern 6 tier.

**What Ripple does not do here.** It does not classify, route by capability or load, or move a message to another inbox.

**Role prompts.**
- Triage: `You are "triage" in Ripple; your specialists are "backend", "frontend" and "infra". For each request in your inbox, send the right specialist a note with the request, the requester's name and the message id, and answer any question you owe yourself, after asking the specialist a question if you need to.`
- Specialist: `You are "backend" in Ripple. Do the work "triage" hands you, send your result to the requester the note names, and reply to triage with a one-line note saying it went.`

---

### Pattern 10: Merge queue / integrator

**Names.** Gas Town: "Refinery", the "Per-rig merge queue processor", which "intelligently merges changes from Polecats, handling conflicts and ensuring code quality before changes reach the main branch". Orca: mail `--type merge_ready` ("when your branch is ready to merge"). Claude Code cross-session messaging: "Coordinate parallel worktrees: ... Claude can tell the other sessions what landed."

**What it is.** Gas Town's mail protocol:
- `POLECAT_DONE` goes from polecat to Witness.
- `MERGE_READY` goes from Witness to Refinery.
- `MERGED` or `MERGE_FAILED` goes from Refinery to Witness.
- `REWORK_REQUEST` asks for "rebase ... due to merge conflicts", with `Conflict-Files`.

**When to use it.** Gas Town: polecats work "on branch, Refinery merges", while Crew "Pushes to main directly". So use it when many parallel branches must land on one target.

**When not to use it.** For human-directed, long-lived work (Gas Town's Crew pushes directly).

**How it maps to Ripple.** Partial.
1. Each builder `send`s the single integrator agent a `result`: branch, head commit, and the test command with its outcome.
2. The integrator handles its inbox "oldest first", which makes a durable single-consumer FIFO; a message stays until acknowledged.
3. For each item it merges with its own git tools and `reply`s with a `result` naming the merge commit (Gas Town's `MERGED`), or with a `note` listing the conflicting files and the rebase needed (`REWORK_REQUEST`).
4. The builder rebases and `reply`s with a new `result`.
5. To announce what landed, the integrator sends one `note` per affected agent.

**What Ripple does not do here.** It does not merge, run CI, order by priority, or share a queue among several integrators. Gas Town's queues give "each message ... to exactly one claimant", with `max_concurrency` and `processing_order`; Ripple has no claimable queue.

**Role prompts.**
- Integrator: `You are "integrator" in Ripple. Treat your inbox, oldest first, as the merge queue: for each ready-to-merge result, rebase, run the tests and merge, then reply with a result giving the merge commit, or with a note listing the conflicting files and the rebase you need.`
- Builder: `You are "builder-1" in Ripple. When your branch is ready, send "integrator" a result with the branch, the head commit and the test command with its outcome; on a rework note, rebase, rerun the tests and reply with a new result.`

---

## 3. A cross-cutting technique worth one paragraph in the guide: pass pointers, not payloads

Three sources say the same thing in their own words:
- Anthropic MARS: "Subagent output to a filesystem to minimize the 'game of telephone.' ... Subagents call tools to store their work in external systems, then pass lightweight references back to the coordinator. This prevents information loss during multi-stage processing and reduces token overhead from copying large outputs through conversation history."
- Agent Relay: "The session is the handoff. The message is the pointer."
- Herdr, on asking an agent to write a long answer "as Markdown in a temporary directory and reply only with the file path" (from Ripple's own `docs/research/alternatives-2026-12-11.md`, not re-read here).

Ripple's 20,000-character body limit and its skill ("Put long evidence in a file or a branch and send its path") already follow this. Ripple's own wake path follows the same rule: "Ripple types only the pointer, never the message".

## 4. Patterns Ripple fits poorly, and why

1. **Broadcast, groups and channels.** These are Orca's `@all`, `@idle`, `@codex` and `@worktree:<id>`, Gas Town's groups (`@town`, `@crew`) and channels with retention, and Agent Relay's `post_message(channel: ...)`. In Ripple every message has one recipient and `@` addresses are refused. Claude Code teams have the same limit: "To reach everyone, send one message per recipient."
2. **Task DAGs, shared task lists and self-claiming queues.** Examples are Orca Tasks with `--deps`, Claude Code self-claim with file locking, Gas Town queues with one claimant, and Agent Relay `dag`. Ripple has no task state and no claimable work.
3. **Launching and supervising agents.** This covers spawning, worktrees, liveness, heartbeats, zombie detection and re-dispatch: Gas Town's Witness and Deacon (`RECOVERED_BEAD`, `RECOVERY_NEEDED`), Orca's escalation with `stopReason`, Claude Code's idle notifications, and Agent Relay's `add_agent`/`remove_agent`. Ripple cannot tell whether an agent is there.
4. **Group chat with speaker selection** (AutoGen and MAF Group Chat). Ripple has no shared thread.
5. **In-process control-transfer handoffs** (OpenAI handoffs, LangGraph swarm, MAF Handoff). These move a live user conversation between agents in one runtime. Ripple connects separate sessions and has no "active agent".
6. **Deterministic workflow enforcement.** Examples are Agent Relay Flows' gates, verification and deterministic steps, Claude Code's `TaskCreated`, `TaskCompleted` and `TeammateIdle` hooks, and Orca's decision gates that block tasks. Ripple carries the messages, while ordering and checks live in prompts.
7. **Permission and approval relays.** Orca's coordinator can `approve` or `deny` a worker's permission prompt; Ripple messages never approve anything, by design.
8. **Interrupting a busy agent.** Orca's `send --interrupt` "stop[s] a busy worker's current turn". In Claude Code, "The receiving Claude reads the message between tool calls during an active turn." A Ripple agent sees news only when it calls `wait` or `inbox`, and `--wake herdr` types only into `idle` or `done` panes.
9. **Cross-machine or federated workers.** Examples are Orca `--on <server>`, Agent Relay hosted, and Claude Code Remote Control. Ripple is loopback-only today.
10. **Ephemeral chatter.** Gas Town: "Default to `gt nudge`. Only use `gt mail send` when the message MUST survive the recipient's session death." Ripple has only persistent messages, so health pings and progress chatter clutter inboxes. Orca has a similar non-waking channel: `task-update --note` "For routine progress without a message or wake".

## 5. Search phrases (from the sources' own wording and page titles)

I have no search-volume data. These are the phrases the sources themselves use, which people are likely to search for.

- **Page titles.**
  - "Building effective agents"
  - "How we built our multi-agent research system"
  - "Orchestrate teams of Claude Code sessions"
  - "Message your other Claude Code sessions"
  - "Agent orchestration" (OpenAI Agents SDK)
  - "Multi-agent" (LangChain)
  - "Workflow orchestrations in Agent Framework"
  - "Group Chat — AutoGen"
  - "Gas Town Mail Protocol"
  - "Gas Town Escalation Protocol"
  - "Orchestration" (Orca)
- **Pattern names.**
  - orchestrator-workers / orchestrator-worker pattern
  - coordinator and workers / lead agent and subagents / team lead and teammates
  - supervisor / hierarchical multi-agent / hub-and-spoke / hub-spoke / manager agent / agents as tools / Magentic
  - parallelization / sectioning / voting / fan-out / scatter-gather / map-reduce / concurrent agents / mixture of agents
  - prompt chaining / pipeline / sequential workflow / chain subagents / cascade
  - routing / router / triage agent / specialist routing
  - evaluator-optimizer / reflection / review loop / verifier / critic / red-team
  - handoff / handoffs / full handoff / handover / swarm (LangGraph swarm)
  - multi-agent debate / competing hypotheses / consensus / mesh / group chat
  - task DAG / shared task list / self-claim / convoy / merge queue / Refinery
  - decision gates / human-in-the-loop / human gates / plan approval / escalation / ask/reply
- **Feature phrasing.**
  - "agent teams" / "subagents" / "cross-session messaging" / "parallel code review" / "spawn teammates"
  - "parallelize or fan out code changes across agents, worktrees or branches" (Orca skill description)
  - "split checkout QA" (Orca example objective)
  - "swarm patterns" / "choosing swarm patterns" (Agent Relay skill name)
  - "Mayor" / "polecats" / "propulsion principle" (Gas Town)
  - "babysit this PR until CI passes" (Agent Relay README)
- **Likely generic queries.** Not found as titles, so treat them as unverified guesses: "multi-agent coding", "run multiple Claude Code agents in parallel", "agent-to-agent messaging", "coordinate AI coding agents".

## 6. Surprises worth knowing

- Anthropic's own research write-up says coding is a weaker fit for multi-agent than research ("most coding tasks involve fewer truly parallelizable tasks than research"), at about 15× chat tokens.
- Anthropic's research system runs subagents synchronously, and names what that costs: "the lead agent can't steer subagents, subagents can't coordinate". Asynchronous messaging addresses exactly that gap, though the article says async adds "challenges in result coordination, state consistency, and error propagation".
- Claude Code agent teams also have no broadcast ("send one message per recipient"). Their other limits are "One team per session", "No nested teams", "Lead is fixed" and "No session resumption with in-process teammates". A persistent inbox per named agent is Ripple's clearest difference from them.
- Two framework sources are archived. microsoft/autogen is "archived and no longer maintained" in favour of Microsoft Agent Framework, and langchain-ai/langgraph-supervisor-py is archived; its README now recommends "using the **supervisor pattern directly via tools**".
- Agent Relay removed its local broker ("The local broker was removed."). Its "choosing-swarm-patterns" skill (24 patterns) cites `packages/sdk/src/workflows/types.ts`, which is absent at the pinned commit.
- Gas Town tells agents to avoid persistent mail for routine traffic, because every mail is a Dolt commit. This counterpoint matters for Ripple's all-persistent design.
- Inside Ripple: at `ba2c7da`, `skills/ripple/SKILL.md` still says "Nothing wakes an idle session", while `--wake herdr` has been merged (marked built, not yet run inside Herdr). That may be intended until Herdr is verified, but the skill and the guide should agree.

## Unverified

- **Agent Relay docs site** (agentrelay.com/docs/markdown/agents.md and flows.md). These were read only through a summarizing fetch tool, so quotes like "The session is the handoff. The message is the pointer." were not compared byte for byte. The docs show no version.
- **Agent Relay swarm patterns.** The 10+14 pattern vocabulary comes from a repo-internal agent skill (`.agents/skills/choosing-swarm-patterns/SKILL.md`, last changed 2026-11-06). Its code citations point to files absent at `3a6a4d0`. Whether a shipped Agent Relay product still exposes `swarm.pattern` is not verified.
- **OpenAI Agents SDK, LangChain "Multi-agent", AutoGen "Group Chat" and MAF "Workflow orchestrations".** These were read through the fetch tool, and no versions are shown on the pages. The LangChain comparison table and part of the OpenAI wording were paraphrased by the tool and are marked so above. MAF's page metadata says `updated_at: 2026-08-25`.
- **Claude Code sub-agents page.** Read through the fetch tool, with only the first 100,000 characters covered. The agent-teams and cross-session-messaging pages were returned as raw Markdown.
- **Anthropic quotes.** Checked against the raw page text (`curl`), so they are verified.
- **The Herdr quote in section 3.** Taken from Ripple's earlier research note, not re-read from Herdr.
- **Search phrases.** Their popularity is not measured.
- **Gas Town escalation categories.** The categories table (`decision`, `help`, `blocked`, ...) is marked "(future)" in its doc and is not implemented as CLI flags.

## Sources

| Source | Version / commit | Read |
|---|---|---|
| Ripple | `main` at `ba2c7da` (merge of PR #112). Files: `src/messaging/infrastructure/mcp/*ToolHandler.ts`, `src/messaging/domain/value-objects/{Kind,Body,WaitTimeout}.ts`, `skills/ripple/SKILL.md`, `website/src/content/docs/{learn/agents-and-addresses,reference/cli,start/status,start/alternatives,guides/wake-agents-in-herdr}.md` | 2026-12-11 |
| Orca (stablyai/orca) | commit `892d28cf4e2da7a40d363092780b2a9a4e575fde`, release v1.4.305 | 2026-12-11 |
| Gas Town (gastownhall/gastown) | commit `94cc82289d2ead275a62e1db4ef1d4ada4a1f98e`, release v1.2.1 | 2026-12-11 |
| Agent Relay (AgentWorkforce/relay) | commit `3a6a4d00616d76e760c2969a14c030e545180944`, release v18.22.0 | 2026-12-11 |
| Agent Relay Flows (agentworkforce/flows) | commit `fa65e6820a361dba12837eb19799a817f164f1d4` | 2026-12-11 |
| agentrelay.com docs | unversioned | 2026-12-11 |
| Claude Code docs | unversioned pages (feature notes cite v2.1.224+ for cross-session messaging) | 2026-12-11 |
| Anthropic, "Building effective agents" | published Dec 19, 2024 | 2026-12-11 |
| Anthropic, "How we built our multi-agent research system" | published Jun 13, 2025 | 2026-12-11 |
| OpenAI Agents SDK, "Agent orchestration" | unversioned page; repo HEAD `fde9e0b` | 2026-12-11 |
| LangChain "Multi-agent" | unversioned | 2026-12-11 |
| langgraph-swarm-py | commit `794fdb2d970ad4ade931b853498182163553d900` | 2026-12-11 |
| langgraph-supervisor-py (archived) | commit `88859b34017ac3569bbd4a3092c7e77593a0a960` | 2026-12-11 |
| AutoGen "Group Chat" (repo archived) | repo commit `8390985108cb1e3881f5f7297765758d8ad2540c` | 2026-12-11 |
| Microsoft Agent Framework, "Workflow orchestrations" | page `updated_at` 2026-08-25 | 2026-12-11 |

Links:

- Orca:
  - orchestration doc: https://github.com/stablyai/orca/blob/892d28cf4e2da7a40d363092780b2a9a4e575fde/docs/site/content/docs/cli/orchestration.mdx
  - orchestration skill: https://github.com/stablyai/orca/blob/892d28cf4e2da7a40d363092780b2a9a4e575fde/skill-guides/orchestration.md
  - coordinator loop: https://github.com/stablyai/orca/blob/892d28cf4e2da7a40d363092780b2a9a4e575fde/skill-guides/orchestration/references/coordinator-loop.md
  - messaging and gates: https://github.com/stablyai/orca/blob/892d28cf4e2da7a40d363092780b2a9a4e575fde/skill-guides/orchestration/references/messaging-and-gates.md
  - parallel start: https://github.com/stablyai/orca/blob/892d28cf4e2da7a40d363092780b2a9a4e575fde/skill-guides/orchestration/references/parallel-start.md
  - CLI skill (full handoffs, message types): https://github.com/stablyai/orca/blob/892d28cf4e2da7a40d363092780b2a9a4e575fde/skill-guides/orca-cli.md
- Gas Town:
  - mail protocol: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/mail-protocol.md
  - escalation: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/design/escalation.md
  - overview: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/overview.md
  - glossary: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/glossary.md
  - propulsion principle: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/concepts/propulsion-principle.md
  - convoys: https://github.com/gastownhall/gastown/blob/94cc82289d2ead275a62e1db4ef1d4ada4a1f98e/docs/concepts/convoy.md
- Agent Relay:
  - README: https://github.com/AgentWorkforce/relay/blob/3a6a4d00616d76e760c2969a14c030e545180944/README.md
  - choosing-swarm-patterns skill: https://github.com/AgentWorkforce/relay/blob/3a6a4d00616d76e760c2969a14c030e545180944/.agents/skills/choosing-swarm-patterns/SKILL.md
  - orchestrating skill: https://github.com/AgentWorkforce/relay/blob/3a6a4d00616d76e760c2969a14c030e545180944/.agents/skills/orchestrating-agent-relay/SKILL.md
  - docs pages: https://agentrelay.com/docs/markdown/agents.md and https://agentrelay.com/docs/markdown/flows.md
- Agent Relay Flows:
  - README: https://github.com/agentworkforce/flows/blob/fa65e6820a361dba12837eb19799a817f164f1d4/README.md
  - PR review pipeline example: https://github.com/agentworkforce/flows/blob/fa65e6820a361dba12837eb19799a817f164f1d4/examples/pr-review-pipeline/README.md
- Claude Code:
  - agent teams: https://code.claude.com/docs/en/agent-teams
  - subagents: https://code.claude.com/docs/en/sub-agents
  - cross-session messaging: https://code.claude.com/docs/en/cross-session-messaging
- Anthropic:
  - https://www.anthropic.com/engineering/building-effective-agents
  - https://www.anthropic.com/engineering/multi-agent-research-system
- OpenAI Agents SDK: https://openai.github.io/openai-agents-python/multi_agent/
- LangChain: https://docs.langchain.com/oss/python/langchain/multi-agent
- LangGraph:
  - swarm: https://github.com/langchain-ai/langgraph-swarm-py
  - supervisor: https://github.com/langchain-ai/langgraph-supervisor-py
- AutoGen: https://microsoft.github.io/autogen/stable/user-guide/core-user-guide/design-patterns/group-chat.html
- Microsoft Agent Framework: https://learn.microsoft.com/en-us/agent-framework/user-guide/workflows/orchestrations/overview
