# Real run: waking idle agents through Herdr

Run on 2026-12-11, from 12:59:43 to 13:00:20 UTC. Outcome: **passed**.

A coordinator in OMP and a builder in OpenCode ran as interactive sessions, each in its own [Herdr](https://herdr.dev) pane, and exchanged a handover, a question, an answer and a result through `ripple serve --wake herdr`. After the single prompt that started the coordinator, nobody prompted either agent again. Each time one of them had ended its turn and news arrived for it, Ripple typed a pointer into its pane, and it woke, called `wait` and carried on.

## Versions

- ripple: 0.1.0 plus `--wake herdr` from main at 4f2c935 (released in 0.2.0)
- Herdr: 0.9.5, the official release binary, run as an isolated headless server (`herdr server`) with its own HOME. The release publishes no checksums.
- OMP: 19.4.11 (coordinator), from an isolated install with its own HOME, started with `herdr agent start --kind omp -- --auto-approve`
- OpenCode: 2.4.1 (builder), with `github-copilot/claude-sonnet-5.5` set in the project's `opencode.json`, its own config folder, and `herdr agent start --kind opencode -- --auto --standalone`

## The headers that told Ripple where each agent lives

- OMP, `.omp/mcp.json`: `"Ripple-Herdr-Pane": "${HERDR_PANE_ID:-}"` and `"Ripple-Herdr-Socket": "${HERDR_SOCKET_PATH:-}"`
- OpenCode, `opencode.json`: `"Ripple-Herdr-Pane": "{env:HERDR_PANE_ID}"` and `"Ripple-Herdr-Socket": "{env:HERDR_SOCKET_PATH}"`

Both expanded to the right pane: each pointer landed in its own agent's pane.

## The flow

- [x] coordinator handed work to builder (note), then ended its turn
- [x] builder, woken by Ripple, asked the coordinator (question)
- [x] coordinator, woken by Ripple, answered (answer), then ended its turn
- [x] builder delivered its result (result)
- [x] coordinator, woken by Ripple, re-ran `bun test` (5 pass, 0 fail), acknowledged the result and said "Result accepted"

| Sent at | Kind | From | To | Id |
| --- | --- | --- | --- | --- |
| 12:59:53.391Z | note | coordinator | builder | `msg_v97x9abdff7de3y098f1` |
| 12:59:56.895Z | question | builder | coordinator | `msg_ytcyf9gxydmgc69k0wvr` |
| 13:00:02.480Z | answer | coordinator | builder | `msg_kth4dkrkmqknbb24t6dn` |
| 13:00:08.375Z | result | builder | coordinator | `msg_752fscz23f82a9qnsjv4` |

The builder read the note 1.5 seconds after it was sent. The note, question, answer and result took 15 seconds in all.

## The pointers Ripple typed

Read from the panes with `herdr pane read`:

- builder's pane (`w2:p2`): `<ripple>1 new message for builder. Call the ripple wait tool.</ripple>`
- coordinator's pane (`w2:p1`), twice, for the question and for the result: `<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>`

## What the run taught

- `herdr agent start` runs the agent's own executable, so the pane's `PATH` must hold it (and `bun`, for OMP).
- OpenCode's interface takes no `--model` flag: the model goes in `opencode.json`. With `--standalone`, it starts a private server instead of the background service it shares with the operator's other OpenCode sessions.
- The pane transcripts are not published: they hold the shell prompt and machine paths. `messages.md` and `daemon.log` are, redacted.
