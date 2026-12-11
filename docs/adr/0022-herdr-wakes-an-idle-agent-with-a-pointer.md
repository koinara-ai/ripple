# Herdr wakes an idle agent by typing a pointer into its pane

The first notifier adapter (ADR 0009) targets Herdr, a terminal multiplexer that knows, for every pane, whether its agent is `working`, `blocked`, `idle` or `done` (idle and not seen yet). Herdr exposes that state and a prompt method over a local socket. Waking through Herdr works for any harness that runs in a pane, which is why it comes before the per-harness mechanisms.

- **Opt-in.** `ripple serve --wake herdr` binds the Herdr notifier. Without the flag, the `SilentNotifier` stays bound and nothing changes.
- **Where an agent lives comes from the agent's own session.** Every pane that Herdr starts gets `HERDR_PANE_ID` and `HERDR_SOCKET_PATH`. The harness's MCP configuration sends them as two headers, `Ripple-Herdr-Pane` and `Ripple-Herdr-Socket`, interpolated from its environment: `${HERDR_PANE_ID:-}` in Claude Code and in OMP's own `.omp/mcp.json`, `{env:HERDR_PANE_ID}` in OpenCode's `opencode.json`. On every authenticated request that carries a non-empty pane, the daemon records the latest pane and socket for that agent as adapter data. It is a delivery hint, never an address (ADR 0001), and it is replaced whenever a request brings a newer one. A session outside Herdr sends empty headers and records nothing.
- **When it types.** On the port's call (news, and no live wait), the adapter asks Herdr for the pane's agent status. It types only when the status is `idle` or `done`. While the agent is `working`, the adapter keeps the agent pending and listens to Herdr's status events: when that pane turns `idle` or `done` and the agent still has unhandled news, it types then. It never types into a `blocked` pane, which is a person's dialog or approval, nor into an `unknown` one.
- **What it types.** A pointer through `agent.prompt`: `<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>`. The counts are read when it types (ADR 0009), and if they are zero by then, it types nothing.
- **Once per news.** A session that ignores the pointer is not prompted again for the same news. The rule holds by construction, with no memory of announced message ids: the daemon calls the port once per new message, and the adapter types at most once per call. A call that finds the pane `idle` or `done` types at once and keeps nothing. A call that finds it `working` marks the agent pending, and the first `idle` or `done` event for the pane closes the watch, clears the mark and types; the events that follow find nothing pending. Several messages that arrive during one working turn share one pointer, whose count covers them all. (Amended: the first version described a remembered newest message id, which the adapter never needed.)
- **Failures stay in the adapter.** A missing socket, a closed pane or an `agent_blocked` refusal is logged once per agent and cause, and the next piece of news tries again. Nothing reaches the use case, the message or the sender (ADR 0004).

## Considered Options

- **The operator maps agents to panes** (`ripple agent hint builder --herdr-pane w1:p2`): pane ids change whenever a layout is rebuilt, so the mapping would go stale without anyone noticing.
- **Match Herdr's agent names to Ripple's:** it makes two names one convention that nothing enforces, and a renamed pane silently stops waking.
- **A tool the agent calls to report its pane:** one more tool on every agent's interface, and a step the model can forget. The headers need no model action.
- **Type whenever news arrives, whatever the status:** it would land in a working turn or over a person's dialog, which ADR 0009 rules out.
- **Poll Herdr for idle panes:** the event subscription gives the same moment with no polling.

## Consequences

- The skill and the "Connect a harness" guide show the two headers for each harness, and the agent needs no instruction for them.
- The adapter needs a real run inside Herdr before it ships: two agents in panes, the builder idle when the coordinator's answer arrives, and the flow completing without the operator. The same conditions apply as for the harness runs (#70): an isolated install and isolated configuration.
- `--wake` becomes a key of the configuration file once configuration as code lands (#54).
