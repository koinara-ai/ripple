# Real run: waking idle agents in OMP through the Ripple extension

Run from 2026-12-13T06:29:17.098Z to 2026-12-13T06:31:39.053Z, at commit `dd7ec696`. Outcome: **passed**.

A coordinator and a builder, each a long-lived OMP session in its RPC mode, in a workspace of its own, exchanged a handover, a question, an answer and a result through a daemon whose `ripple.toml` says `[daemon] wake = "in-session"` and nothing else, all started by `RIPPLE_REAL_RUN_WAKE=omp bun run real-run` (`scripts/real-run.ts`, `scripts/omp-run.ts`). `ripple apply` registered both agents and wrote each workspace's `.omp/mcp.json`; `ripple wake install omp --dir <workspace>/.omp` wrote the extension into each workspace. The script sent each session one setup prompt on its RPC wire; every later turn began with a pointer the extension sent from inside its own session, when OMP reported it idle with nothing pending.

## Versions and configuration

- ripple: 0.6.1
- OMP: omp/19.4.11, an isolated install with its own logged-in HOME, run as `omp --mode rpc --auto-approve`
- Bun: 1.4.5
- Model: github-copilot/gpt-6-luna for both agents, OMP's default model role in its isolated HOME

```toml
version = 1

[daemon]
wake = "in-session"

[[agent]]
name = "coordinator"
harness = "omp"
mcp_config = "{run}/ws-coordinator/.omp/mcp.json"

[[agent]]
name = "builder"
harness = "omp"
mcp_config = "{run}/ws-builder/.omp/mcp.json"

[skill]
install = ["{run}/ws-coordinator/.agents/skills", "{run}/ws-builder/.agents/skills"]
```

## Preconditions, asserted before anything was sent

- [x] the daemon binds the in-session wake only: its ripple.toml says wake = "in-session", and it has no --wake flag
- [x] the daemon's environment names no RIPPLE_* or HERDR_* variable
- [x] each workspace's extension is the binary's, byte for byte, written by ripple wake install omp
- [x] the coordinator's environment: the harness's own HOME, an OMP daemon folder of its own and XDG folders of the run's own, its token and the run's port, no other wake path's variable
- [x] the builder's environment: the harness's own HOME, an OMP daemon folder of its own and XDG folders of the run's own, its token and the run's port, no other wake path's variable

## The checklist

- [x] during the flow: the daemon saw each agent's token before any prompt
- [x] during the flow: the builder was idle by OMP's signal before the coordinator's setup prompt
- [x] coordinator handed work to builder (note)
- [x] builder asked the coordinator (question)
- [x] coordinator answered (answer)
- [x] builder delivered its result (result)
- [x] coordinator acknowledged the result
- [x] the script sent its busy note while the builder worked, by OMP's signal
- [x] the builder got no pointer before the turn it worked on when the busy note came ended
- [x] coordinator's session got its setup prompt and nothing else but pointers
- [x] coordinator's session got pointers for coordinator only
- [x] coordinator got one pointer per idle stretch that news reached (2)
- [x] every pointer of coordinator's session started a turn while the session was idle
- [x] builder's session got its setup prompt and nothing else but pointers
- [x] builder's session got pointers for builder only
- [x] builder got one pointer per idle stretch that news reached (1)
- [x] every pointer of builder's session started a turn while the session was idle

| Sent at | Kind | From | To | State | Id |
| --- | --- | --- | --- | --- | --- |
| 2026-12-13T06:29:41.613Z | note | coordinator | builder | acknowledged | `msg_sq4q8bdfxg214rrwcqpz` |
| 2026-12-13T06:29:43.839Z | note | script | builder | acknowledged | `msg_ytpe55hnb2wyrwy5kgn1` |
| 2026-12-13T06:29:55.920Z | question | builder | coordinator | acknowledged | `msg_n3x348403ptvaw4ppqea` |
| 2026-12-13T06:30:02.900Z | answer | coordinator | builder | acknowledged | `msg_r9yhdfjj0r3sp4n8p1r6` |
| 2026-12-13T06:31:00.321Z | result | builder | coordinator | acknowledged | `msg_2djp2jf5hsz63crkwdjj` |

## The pointers as received

Every user message of each session, from its RPC transcript (`message_end` frames of role `user`), each with the time the script read it:

- coordinator:
  - 2026-12-13T06:29:27.339Z: (the setup prompt)
  - 2026-12-13T06:29:55.932Z: `<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>`
  - 2026-12-13T06:31:00.350Z: `<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>`
- builder:
  - 2026-12-13T06:29:19.211Z: (the setup prompt)
  - 2026-12-13T06:29:41.626Z: `<ripple>1 new message for builder. Call the ripple wait tool.</ripple>`

## The busy case

Ripple stored the script's note at 2026-12-13T06:29:43.839Z, while the builder worked on a turn its first pointer started, after that turn's first tool call returned. The ends of the builder's turns (terminal `agent_end` frames): 2026-12-13T06:29:25.382Z, 2026-12-13T06:31:06.461Z. The builder's first pointer after the note is above.

## After the run

- No process's environment or command named the run folder after the stop (`ps -axEww`), the sessions' OMP daemons included, since each one's OMP_DAEMON_DIR is in the run folder.
- The run's secrets were removed at its end, and no file of the run folder held a token afterwards (searched in memory, counted only).
- No file of the harness's own HOME changed during the run held a token afterwards (searched in memory, counted only); each extension was written to its workspace's `.omp/extensions/`, never there.

## Files

- `messages.md`: every message, as `ripple inspect message` prints it.
- `daemon.log`: the daemon log on stderr.
- `idle-timeout/`: the measurement of Bun's idle timeout on a held request (ADR 0043).
- `rpc-probe/`: the probe of OMP's RPC mode: a project extension loads, an idle send starts a turn, and OMP reports idle inside `agent_end`.

Harness transcripts are never published: only the user messages above come from the sessions.
