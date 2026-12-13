# Waking an idle session is left to notifier adapters

Making an idle session start a turn takes a mechanism specific to one harness or environment: typing into a Herdr pane with `herdr agent prompt`, OpenCode's HTTP API, Claude Code's `asyncRewake` hook, an OMP or Pi extension, the Codex app-server. None is common to all harnesses, several are opt-in or experimental, and none has been run against Ripple. So this version builds none of them. The daemon still hands every piece of news to a `Notifier` port, bound to an adapter that does nothing, so that a later adapter needs no change to the use cases.

- **When.** After the commit, outside its transaction, once for each agent that got news and had no live wait when the signal was raised (ADR 0008). An agent in a wait is already working, and text typed into its session would land in that turn: Claude Code queues it, while Codex and OpenCode steer the turn with it. Orca makes the same split: it resolves waiters first and pushes only when nobody waits.
- **What the port receives.** The agent's name, and nothing else. An adapter that delivers later, for example once Herdr reports the agent idle, reads the agent's news counts right before it hands the pointer over: one that delivers the pointer itself, as Herdr's and Claude Code's do, and so never announces news that a wait has already taken, while one whose harness delivers it later, as OpenCode queues it (ADR 0037), may announce news a wait took meanwhile, and the agent then calls `wait` once for nothing. So may a wake path inside the session that keeps a count it was answered until its session is idle (ADR 0044). (Amended: every adapter was said to read the counts as it delivered, and so never to announce news a wait had taken, #296.) (Amended: the kept count of a news request, #295.)
- **A hint, never state.** The call returns at once and never fails the use case. Delivery runs in the background. An adapter's retries, failures, attempt records and delivery hints (a Herdr pane and socket, a harness session id) are its own data, never message or question state (ADR 0004). A delivery hint is never an address (ADR 0001).
- **A pointer, never the body.** A notification carries at most the agent's name, counts and the tool to call, such as `<ripple>2 new messages for builder-1. Call the ripple wait tool.</ripple>`. The body stays in the store, where the agent reads it with its own token. Typed text is length-limited, and a body typed into a session would be an injection path.
- **Only the model marks news.** Anything that runs outside the model, such as a notifier adapter, a harness hook or a background `ripple` process, reads news counts and marks nothing. If it marked messages read, the model's next wait would find nothing.

## Considered Options

- **Build the Herdr adapter now:** no harness has been run under Herdr, and its open questions (typing into a busy session, a person's unfinished draft, an approval dialog reported as idle) need a real run per harness.
- **MCP push as the notifier:** no harness shows it to the model by default (ADR 0008). It can come back as one more adapter for harnesses that opt in, though not for OMP, whose `mcp.notifications` would inject into a working turn: OMP wakes through an extension instead (ADR 0043). (Amended: OMP with `mcp.notifications` was named as such an adapter, #297.)
- **Notify on every piece of news, waiting or not:** it types into a session that is already handling its news.
- **No port until the first adapter:** the brief asks for notification separate from storage, and ADR 0004's rule that a failed notification changes nothing needs one place where failures stop.

## Consequences

- A later adapter brings its own configuration per agent, its own record of attempts and its own tests.
- The query that reads an agent's news counts and marks nothing lives inside the daemon in this version. A harness hook or a background waiter outside the daemon needs it exposed, which is that later adapter's work: the `news` tool exposes it (ADR 0044). (Amended: it was not exposed yet, #295.)
