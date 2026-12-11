# First increment: real run

Run from 2026-12-11T10:04:46.973Z to 2026-12-11T10:05:21.975Z. Outcome: **passed**.

A coordinator in Claude Code and a builder in OpenCode, both real headless sessions, exchanged messages through a real `ripple serve`, all started by `scripts/real-run.ts`. Nothing in this run is simulated. The script plays the operator: Ripple v0.1 wakes no idle session, so it starts the builder once the coordinator has handed it work.

## Versions

- ripple: 0.1.0
- Claude Code: 2.1.345 (Claude Code)
- OpenCode: opencode v2.4.1
- Bun: 1.4.5
- Coordinator model: claude-opus-5-5
- Builder model: github-copilot/claude-sonnet-5.5
- Isolation: minimal environment; Claude Code with --setting-sources project,local; OpenCode with its own config folder

## The flow

- [x] coordinator handed work to builder (note)
- [x] builder asked the coordinator (question)
- [x] coordinator answered (answer)
- [x] builder delivered its result (result)

| Sent at | Kind | From | To | Id |
| --- | --- | --- | --- | --- |
| 2026-12-11T10:04:54.229Z | note | coordinator | builder | `msg_q61eek6yb6qz9t8t89a5` |
| 2026-12-11T10:05:03.398Z | question | builder | coordinator | `msg_naswmygwc2br7d42jb2z` |
| 2026-12-11T10:05:05.809Z | answer | coordinator | builder | `msg_keyrev589vzmvp6z6p0q` |
| 2026-12-11T10:05:12.393Z | result | builder | coordinator | `msg_1zd34knetjkywhb7je1n` |
| 2026-12-11T10:05:17.698Z | note | coordinator | builder | `msg_fyxmp9ns9ka68x5vvqar` |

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
