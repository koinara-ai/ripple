# Real run: waking idle agents through Herdr

Run from 2026-12-11T22:43:35.609Z to 2026-12-11T22:44:59.927Z. Outcome: **passed**.

A coordinator in OMP and a builder in OpenCode ran as interactive sessions, each in its own [Herdr](https://herdr.dev) pane, and exchanged a handover, a question, an answer and a result through a daemon that wakes through Herdr, all started by `RIPPLE_REAL_RUN_WAKE=herdr bun run real-run` (`scripts/real-run.ts`). The run's `ripple.toml` says `[daemon] wake = "herdr"`, and `ripple apply` registered both agents and wrote their configurations. The script prompted the coordinator once and never prompted the builder: every other turn began with a pointer Ripple typed into the agent's pane.

## Versions

- ripple: 0.4.0
- Herdr: herdr 0.9.5, the release binary, run as an isolated headless server with a HOME of its own made for the run
- OMP: omp/19.4.11 (coordinator), an isolated install with its own HOME, started with `herdr agent start --kind omp -- --auto-approve`
- OpenCode: opencode v2.4.1 (builder), started with `herdr agent start --kind opencode -- --auto --standalone`
- Bun: 1.4.5
- Builder model: github-copilot/claude-sonnet-5.5, set in the run's own OpenCode config folder
- Isolation: the server and every pane with a minimal environment and no SHELL; OMP with its own HOME and a daemon folder of the run's own; OpenCode with a HOME of its own and a data folder that holds only a link to the operator's login

## The headers `ripple apply` wrote

- `.omp/mcp.json`: `"Ripple-Herdr-Pane": "${HERDR_PANE_ID:-}"` and `"Ripple-Herdr-Socket": "${HERDR_SOCKET_PATH:-}"`
- `opencode.json`: `"Ripple-Herdr-Pane": "{env:HERDR_PANE_ID}"` and `"Ripple-Herdr-Socket": "{env:HERDR_SOCKET_PATH}"`

## The checklist

- [x] coordinator handed work to builder (note)
- [x] builder asked the coordinator (question)
- [x] coordinator answered (answer)
- [x] builder delivered its result (result)
- [x] coordinator acknowledged the result
- [x] coordinator's pane shows a pointer for coordinator
- [x] coordinator's pane shows no pointer for another agent
- [x] builder's pane shows a pointer for builder
- [x] builder's pane shows no pointer for another agent
- [x] the script sent exactly one prompt

| Sent at | Kind | From | To | State | Id |
| --- | --- | --- | --- | --- | --- |
| 2026-12-11T22:43:47.484Z | note | coordinator | builder | acknowledged | `msg_ze4pcbwfxdz95pfgk5k1` |
| 2026-12-11T22:43:54.715Z | question | builder | coordinator | acknowledged | `msg_9yxwy32tdhme1aaswrtb` |
| 2026-12-11T22:44:05.020Z | answer | coordinator | builder | acknowledged | `msg_v5rcjnxcye9qnsey11d4` |
| 2026-12-11T22:44:15.850Z | result | builder | coordinator | acknowledged | `msg_41fydsqd1gkv35eva9tc` |

## The pointers Ripple typed

Read from each pane with `herdr pane read`, in its `recent` and `recent-unwrapped` views, with box borders stripped and wrapped lines joined. Each pane lists the largest set one read showed:

- coordinator's pane (`w1:p1`), 2 pointers:
  - `<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>`
  - `<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>`
- builder's pane (`w1:p2`), 1 pointer:
  - `<ripple>1 new message for builder. Call the ripple wait tool.</ripple>`

Prompts the script sent: 1, to the coordinator.

## Files

- `messages.md`: every message, as `ripple inspect message` prints it.
- `daemon.log`: the daemon log on stderr.

Pane and harness transcripts are never published: they hold the shell prompt, with the machine's host and user names, and machine paths. Only the pointer lines above come from the panes.
