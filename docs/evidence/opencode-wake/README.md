# Real run: waking idle agents through OpenCode

Run from 2026-12-13T02:49:59.040Z to 2026-12-13T02:51:25.657Z, at commit `f2a1f8b7`. Outcome: **passed**.

A coordinator and a builder, each an OpenCode session in a workspace of its own, both on one shared OpenCode service, exchanged a handover, a question, an answer and a result through a daemon whose `ripple.toml` says `[daemon] wake = "opencode"`, all started by `RIPPLE_REAL_RUN_WAKE=opencode bun run real-run` (`scripts/real-run.ts`, `scripts/opencode-run.ts`). `ripple apply` registered both agents and wrote each workspace's `opencode.json`. The script created each session with OpenCode's own client (`opencode run`, without `--standalone`), which sends the setup prompt and ends when that turn ends; the session lives on in the service, and every later turn began with a pointer Ripple queued through the service's API.

## Versions

- ripple: 0.6.1
- OpenCode: opencode v2.5.1, the release's opencode-darwin-arm64.zip with SHA-256 `f24bb17c7176a9064827b5098d953583aed4df89b01432ae99abfe3e6068e5ca`, run as one shared background service with a HOME and XDG folders of the run's own
- Bun: 1.4.5
- Model: github-copilot/claude-sonnet-5.5 for both agents, set in the run's own OpenCode configuration folder

## Isolation and preconditions, asserted before anything was sent

- [x] the zip's SHA-256 is the release's (f24bb17c7176a9064827b5098d953583aed4df89b01432ae99abfe3e6068e5ca)
- [x] the binary reports opencode v2.5.1
- [x] the service answers GET /api/info with the pid its file names (14425), a live process of this user: the client refuses any other
- [x] the run's service listens, by its service file, on the port the run gave it, not OpenCode's default 49374
- [x] the daemon's environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable
- [x] the service's environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable
- [x] each workspace's opencode.json holds only the entry's type, URL and Authorization header: apply added nothing for the wake
- [x] the daemon binds the opencode wake only: its ripple.toml says wake = "opencode", and it has no --wake flag

## Isolation and state checked during the flow, each when it says

- [x] the builder's client's environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable; read as its setup prompt went out
- [x] the builder was idle by OpenCode's signal before the coordinator's setup prompt; read after the busy note was handled
- [x] the coordinator's client's environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable; read as its setup prompt went out

## Configuration

```toml
version = 1

[daemon]
wake = "opencode"

[[agent]]
name = "coordinator"
harness = "opencode"
mcp_config = "{run}/ws-coordinator/opencode.json"

[[agent]]
name = "builder"
harness = "opencode"
mcp_config = "{run}/ws-builder/opencode.json"

[skill]
install = ["{run}/ws-coordinator/.agents/skills", "{run}/ws-builder/.agents/skills"]
```

Each workspace's `opencode.json`, as `ripple apply` wrote it: `mcp.servers.ripple` with `type: "remote"`, the daemon's URL and `Authorization: Bearer {redacted}`. The run's OpenCode configuration folder sets the model and allows every tool, so turns started through the API need no person.

## The checklist

- [x] precondition: the zip's SHA-256 is the release's (f24bb17c7176a9064827b5098d953583aed4df89b01432ae99abfe3e6068e5ca)
- [x] precondition: the binary reports opencode v2.5.1
- [x] precondition: the service answers GET /api/info with the pid its file names (14425), a live process of this user: the client refuses any other
- [x] precondition: the run's service listens, by its service file, on the port the run gave it, not OpenCode's default 49374
- [x] precondition: the daemon's environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable
- [x] precondition: the service's environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable
- [x] precondition: each workspace's opencode.json holds only the entry's type, URL and Authorization header: apply added nothing for the wake
- [x] precondition: the daemon binds the opencode wake only: its ripple.toml says wake = "opencode", and it has no --wake flag
- [x] during the flow: the builder's client's environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable; read as its setup prompt went out
- [x] during the flow: the builder was idle by OpenCode's signal before the coordinator's setup prompt; read after the busy note was handled
- [x] during the flow: the coordinator's client's environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable; read as its setup prompt went out
- [x] coordinator handed work to builder (note)
- [x] builder asked the coordinator (question)
- [x] coordinator answered (answer)
- [x] builder delivered its result (result)
- [x] coordinator acknowledged the result
- [x] the script sent its note while the builder was listed active
- [x] the busy builder's pointer came only after its turn ended
- [x] coordinator's session got its setup prompt and nothing else but pointers
- [x] coordinator's session got pointers for coordinator only
- [x] coordinator got one pointer per batch (2 batches)
- [x] builder's session got its setup prompt and nothing else but pointers
- [x] builder's session got pointers for builder only
- [x] builder got one pointer per batch (3 batches)

| Sent at | Kind | From | To | State | Id |
| --- | --- | --- | --- | --- | --- |
| 2026-12-13T02:50:06.080Z | note | script | builder | acknowledged | `msg_67rfwpc5dwve5g804vw8` |
| 2026-12-13T02:50:38.142Z | note | coordinator | builder | acknowledged | `msg_m3d23prjknsm3xd28zge` |
| 2026-12-13T02:50:41.313Z | question | builder | coordinator | acknowledged | `msg_m16kybtkt5je47masjrh` |
| 2026-12-13T02:50:43.518Z | answer | coordinator | builder | acknowledged | `msg_t7svwwrwsad9jszp1zkk` |
| 2026-12-13T02:50:51.262Z | result | builder | coordinator | acknowledged | `msg_5f74d1ws9v4ytpydj5tv` |

## The pointers as received

Every user message of each session, from OpenCode's `GET /api/session/:sessionID/message`, oldest first, at the service's clock:

- coordinator's session `ses_d92b0d0bdffeA4IkHs3HtA7bRI`:
  - 2026-12-13T02:50:35.944Z: (the setup prompt)
  - 2026-12-13T02:50:41.341Z: `<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>`
  - 2026-12-13T02:50:51.301Z: `<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>`
- builder's session `ses_d92b15d96ffecGQhIk9vbmX3br`:
  - 2026-12-13T02:50:00.082Z: (the setup prompt)
  - 2026-12-13T02:50:33.437Z: `<ripple>1 new message for builder. Call the ripple wait tool.</ripple>`
  - 2026-12-13T02:50:38.165Z: `<ripple>1 new message for builder. Call the ripple wait tool.</ripple>`
  - 2026-12-13T02:50:43.557Z: `<ripple>1 new message for builder. Call the ripple wait tool.</ripple>`

## The busy case

Ripple stored the script's note at 2026-12-13T02:50:06.080Z, while `GET /api/session/active` listed the builder's session. The ends of the builder's turns, from the `idle` marks in its session's messages: 2026-12-13T02:50:33.419Z, 2026-12-13T02:50:35.240Z, 2026-12-13T02:50:42.158Z, 2026-12-13T02:50:53.358Z. The first pointer of the builder's session after the note is above. Both clocks are servers' on one machine: Ripple's and OpenCode's.

## The state table

| State | Covered by |
| --- | --- |
| Idle | `The OpenCode notifier posts one pointer to an idle session, reading the count after every check`; this run: every pointer below went to an idle session |
| Working (news mid-turn) | `The OpenCode notifier posts nothing to a running session, and posts the pointer when its turn ends`, `... checks again when a turn ends while the check that found it running is in flight`, the table `... runs one check per agent at a time`; this run: the busy case below |
| Blocked (a person's dialog) | `... posts nothing while a permission is pending, and checks again when the turn ends`, `... posts nothing while a form is pending, ...`, `... keeps an agent pending that is blocked when its busy turn ends, until the next end`. In this run: Unverified, since the run allows every tool by configuration, so no dialog arises. Whether a session waiting on a permission is listed in `session.active` is Unverified (not measured); the adapter treats a pending permission or form as blocked either way |
| Turn ended by a person's interrupt | `The OpenCode client's event stream subscribes to the three ends of a turn, and reports the subscription and each end` (`session.execution.interrupted`); this run: Unverified, nobody interrupted a turn |
| Turn ended by an API error | the same client test (`session.execution.failed`); this run: Unverified, no turn failed |
| Session started or resumed and left idle | the tests of `The OpenCode delivery hints` (its table); `Waking an idle agent through OpenCode wakes nobody whose latest tool call carried no session`; this run: each setup prompt makes its agent call a Ripple tool first |
| Session ended or address stale | `The OpenCode client's service file calls nothing else when /api/info answers %s` (its stale-file row), `... sends nothing, password included, to a service whose pid is a process that has ended`, `... never trusts a stale file again, even once its pid is a live process of ours`, `The OpenCode notifier keeps an agent pending through a failed check, and posts at the next end of its turn`, `The OpenCode client fails with a cause that names the status %i and never the password` (its 404 row), `The OpenCode notifier logs a refused password once over several news` (logging once is shown for the 401 case only); this run: Unverified |
| Daemon restart | Unverified: hints and pending agents live in memory (ADR 0037, Consequences), as Herdr's do; not tested |
| Pointer ignored, session stops again | `The OpenCode notifier posts nothing more after its pointer, whatever the session reports`; this run: one pointer per batch |
| News with no unread message | `NewsPointer` (`news for <agent>`, the existing tests); this run: Unverified, every news was a message |
| News a `wait` took before the pointer lands | `The OpenCode notifier posts one pointer to an idle session, reading the count after every check` pins the count right before the post, and ADR 0009 is amended (ADR 0037); this run: Unverified, no wait raced a pointer |

## After the run

- No process's environment or command named the run folder after the stop (`ps -axEww`).
- The operator's OpenCode configuration and state files and their login: 3481 files before, every one hashing the same after the run.
- The operator's own service file named the same pid before and after the run.
- The run's secrets were removed at its end, and no file of the run folder held a token or the service's password afterwards (searched in memory, counted only).

## Files

- `messages.md`: every message, as `ripple inspect message` prints it.
- `daemon.log`: the daemon log on stderr.

Harness transcripts are never published: only the user messages above come from the sessions.
