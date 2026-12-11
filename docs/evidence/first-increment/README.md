# First increment: real run

Run from 2026-12-11T08:21:49.282Z to 2026-12-11T08:23:43.091Z. Outcome: **passed**.

A coordinator in Claude Code and a builder in OpenCode, both real headless sessions, exchanged messages through a real `ripple serve`, all started by `scripts/real-run.ts`. Nothing in this run is simulated. The script plays the operator: Ripple v0.1 wakes no idle session, so it starts the builder once the coordinator has handed it work.

## Versions

- ripple: 0.0.0
- Claude Code: 2.1.345 (Claude Code)
- OpenCode: opencode v2.4.1
- Bun: 1.4.5
- Coordinator model: claude-opus-5-5
- Builder model: OpenCode's configured default

## The flow

- [x] coordinator handed work to builder (note)
- [x] builder asked the coordinator (question)
- [x] coordinator answered (answer)
- [x] builder delivered its result (result)

| Sent at | Kind | From | To | Id |
| --- | --- | --- | --- | --- |
| 2026-12-11T08:21:59.085Z | note | coordinator | builder | `msg_yh6aqfhsjacy32medv9j` |
| 2026-12-11T08:22:39.511Z | question | builder | coordinator | `msg_1e91je3q811rbvyd7f9n` |
| 2026-12-11T08:22:42.968Z | answer | coordinator | builder | `msg_k9e7cq9w45hpmwzk554m` |
| 2026-12-11T08:23:26.520Z | result | builder | coordinator | `msg_32jr96109y4tw849wx09` |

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
