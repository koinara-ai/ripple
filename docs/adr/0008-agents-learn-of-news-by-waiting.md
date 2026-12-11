# Agents learn of news by waiting for it

No surveyed harness shows a server push to the model by default, and nothing common to them can make an idle session start a turn. So in this version Ripple wakes no one: an agent learns of its news only by asking for it. The `wait` tool asks and, when there is no news yet, holds the call until news arrives or its timeout passes. An agent that needs another agent's answer or result waits instead of ending its turn, because once its turn ends nothing reaches it until its operator prompts it again.

- **News.** For one agent: every message addressed to it that is not yet read, and every abandoned question it asked or was asked whose abandonment it did not cause and has not been told about. A withdrawal is news for the question's recipient. A removal is news for the other agent of every question it abandons.
- **Input.** One optional argument, `timeout_seconds`: an integer from 0 to 600, default 50. Values outside that range are refused. 0 checks without blocking. A wait covers all of the agent's news, with no filter by conversation, sender or question.
- **Result.** As soon as the agent has news, the wait returns:
  - up to 10 unread messages, oldest first, with their content, exactly as `read` without ids returns them, and marked `read` in the same transaction (ADR 0004). The batch stops early rather than make the result longer than 50,000 characters, the size above which Claude Code saves a tool result to a file instead of showing it to the model, but it always holds at least one message;
  - every untold abandonment: the question, the other agent, and the cause (the asker withdrew it, or which agent was removed), marked told in the same transaction;
  - how many unread messages are left beyond the batch.

  When the timeout passes with no news, the wait succeeds and says that nothing arrived. A wait never acknowledges.
- **Level, not edge.** A wait reads the store, never an event queue. After each commit that gives agents news, the application raises a signal for each of them, and every live wait of those agents reads the store again. The signal carries no data. News that arrived while nobody was waiting is found by the next wait at once, a daemon restart loses nothing a wait needs, and a lost signal costs at most one timeout.
- **What raises the signal.** A send or a reply, for its recipient. A withdrawal, for the question's recipient. Removing an agent, for the other agent of each question it abandons and for the removed agent. Rotating a token, for its agent. Reading and acknowledging raise nothing.
- **Several sessions.** Every live wait of the agent reads the store again. The first to commit takes the batch, and the others keep waiting. ADR 0001 asks for one live session per agent.
- **Ending early.** A wait whose client cancels or disconnects ends and changes nothing: the SDK's abort signal reaches the handler, and messages are marked read only in the transaction that builds the result. Rotating the agent's token or removing the agent ends its waits with the refusal its next call would get, so an old token stops receiving content at once (ADR 0002). A graceful daemon stop ends every wait with the no-news result; a crash drops them. A result lost after its commit leaves its messages read and open, and the inbox listing finds them (ADR 0004).
- **Why 50 seconds.** Each harness cuts a tool call that runs too long, and the model learns nothing useful from the error. Claude Code 2.1.345 gives an HTTP server 60 s to start answering each request: measured in a real session, the call was cancelled at 60.0 s and the model saw only "The operation timed out." Pi also allows 60 s per request. By default Copilot CLI allows 180 s, Codex and goose 300 s, and Gemini CLI and OMP 600 s. OpenCode allows 12 hours, and let a measured 320 s call finish. A 50 s default fits the strictest of these with 10 s to spare. It also keeps a message the operator types within a minute of the agent, because Claude Code holds typed messages until the running tool call ends. A longer timeout is for an operator who raised the harness's limit and tells the agent the value. The 600 s ceiling matches the longest default limits, and bounds how long a waiter outlives a client that vanished without closing its connection.

## Considered Options

- **Server push** (`subscriptions/listen`, resource updates, Claude Code channels): it reaches no model in a default setup of any surveyed harness. Claude Code and OpenCode both opened `subscriptions/listen` in the measured sessions and never used it for the model.
- **End the turn and be woken**, as Orca's skill teaches: it needs a wake path per harness, which this version does not build (ADR 0009).
- **A wait that returns ids or counts and changes nothing**, followed by `read`: every wake would cost the model one more step. Counts without marking are kept for wake paths that run outside the model (ADR 0009).
- **A cursor** (`after` a sequence number): the model would have to carry it across context compactions (ADR 0004).
- **An event queue per agent, kept in memory:** lost on restart, and it misses news that arrived while nobody waited.
- **Filters by conversation or question:** an agent blocked on one question would sleep through other messages, such as an instruction to stop. A filter can be added later as an optional argument.
- **A longer default, such as 300 s:** Claude Code cuts it at 60 s, and the model learns nothing from the error.
- **Telling only the asker of an abandonment:** the recipient of a withdrawn question would keep working on an answer that Ripple will refuse.

## Consequences

- Each question records, for the agent that did not cause its abandonment, whether that agent has been told.
- Each empty wait costs the model one step. A coordinator that waits an hour at the default makes about 72 calls. The setup docs give each harness's tool-call limit, how to raise it, and the `timeout_seconds` to put in the operator's prompt. In an interactive Claude Code session, a call that runs past two minutes moves to a background task, and an HTTP call with no response fails after five minutes, so a longer wait there needs those limits changed too.
- The MCP route keeps Bun's idle timeout off for every authenticated request (ADR 0003), or 2025-era waits die at about 12 s. (Amended: a refused request keeps Bun's default.)
- The agent skill teaches waiting in a loop while blocked on another agent, checking with `timeout_seconds: 0` after each step and before ending a turn, and listing the inbox after a wait that failed.
