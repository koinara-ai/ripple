# Real run: OMP coordinator, OpenCode builder

Run from 2026-12-11T11:03:52.407Z to 2026-12-11T11:07:20.640Z. Outcome: **passed**.

A coordinator in OMP and a builder in OpenCode, both real headless sessions, exchanged messages through a real `ripple serve`, all started by `scripts/real-run.ts`. Nothing in this run is simulated. The script plays the operator: Ripple v0.1 wakes no idle session, so it starts the builder once the coordinator has handed it work.

## Versions

- ripple: 0.1.0
- OMP: omp/19.4.11
- OpenCode: opencode v2.4.1
- Bun: 1.4.5
- Coordinator model: gpt-6-luna
- Builder model: github-copilot/claude-sonnet-5.5
- Isolation: minimal environment; OMP from an isolated install with its own HOME; OpenCode with its own config folder

## The flow

- [x] coordinator handed work to builder (note)
- [x] builder asked the coordinator (question)
- [x] coordinator answered (answer)
- [x] builder delivered its result (result)

| Sent at | Kind | From | To | Id |
| --- | --- | --- | --- | --- |
| 2026-12-11T11:04:50.181Z | note | coordinator | builder | `msg_67v4fdf35skrzcx439qp` |
| 2026-12-11T11:05:49.749Z | question | builder | coordinator | `msg_v763rhkvfpev163t4a9p` |
| 2026-12-11T11:06:14.559Z | answer | coordinator | builder | `msg_dakr5dxjnbhv6df2zce8` |
| 2026-12-11T11:06:20.591Z | result | builder | coordinator | `msg_zqpejyr8yz87gj6h748c` |

## Sessions

- coordinator: exit 0
- builder: exit 0

## Files

- `messages.md`: every message, as `ripple inspect message` prints it.
- `coordinator.transcript.md`: the coordinator's session in Claude Code, curated: what it said, its Ripple calls and its workspace actions.
- `builder.transcript.md`: the builder's session in OpenCode, curated the same way.
- `daemon.log`: the daemon log on stderr.
- `workspace-test-run.txt`: `bun test` in the workspace after the run.
- `slugify.ts.txt` and `slugify.test.ts.txt`: the builder's work.

Raw harness transcripts are never published: they carry the operator's personal setup.
