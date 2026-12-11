# First increment: real run

Run from 2026-12-11T07:42:00.580Z to 2026-12-11T07:43:52.409Z. Outcome: **passed**.

A coordinator in Claude Code and a builder in OpenCode, both real headless sessions with their default models, exchanged messages through a real `ripple serve`, all started by `scripts/real-run.ts`. Nothing in this run is simulated. The script plays the operator: Ripple v0.1 wakes no idle session, so it starts the builder once the coordinator has handed it work.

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
| 2026-12-11T07:42:10.354Z | note | coordinator | builder | `msg_kxcmwjvheam8q0hqfk89` |
| 2026-12-11T07:42:49.173Z | question | builder | coordinator | `msg_z89vtx0g9gd9aqbn0yxh` |
| 2026-12-11T07:42:52.656Z | answer | coordinator | builder | `msg_y07n09mfackv3j9q8x3q` |
| 2026-12-11T07:43:32.738Z | result | builder | coordinator | `msg_9za0bfd5senkbyv6dmf1` |
| 2026-12-11T07:43:45.906Z | note | coordinator | builder | `msg_bw3bqnng9d525x8nmfhh` |

## Sessions

- coordinator: exit 0
- builder: exit 0

## Files

- `messages.md`: every message, as `ripple inspect message` prints it.
- `coordinator.claude-code.jsonl`: the coordinator session, Claude Code `stream-json`.
- `builder.opencode.jsonl`: the builder session, OpenCode `--format json`.
- `daemon.log`: the daemon log on stderr.
- `workspace-test-run.txt`: `bun test` in the workspace after the run.
- `slugify.ts.txt` and `slugify.test.ts.txt`: the builder's work.
