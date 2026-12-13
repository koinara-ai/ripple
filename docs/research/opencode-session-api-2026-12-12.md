# OpenCode's session API, as Ripple's OpenCode wake uses it

All sources were read on **2026-12-12**, for issue #296 (waking an idle OpenCode agent through OpenCode's own server API). OpenCode's code was read from a shallow clone of the tag `v2.5.1`; the probe of section 3 ran OpenCode 2.5.1's release binary. Link prefixes (`[oc]`, followed by a path and line numbers) resolve to the Sources list at the end. "Inference" marks a conclusion drawn from the sources, not something a source says. Claims that no source settles are listed under "Unverified".

The question: which facts of OpenCode 2.5.1's server API does the wake adapter of #296 rely on, does each hold at a pinned commit, and do two Ripple agents, each with its own token, reach Ripple as themselves from sessions of **one** shared OpenCode service (the precondition `harness-waking-2026-12-11.md` section 3 set for this path)?

## Versions read

| Source | Version | What was read |
| --- | --- | --- |
| OpenCode | 2.5.1 | `anomalyco/opencode` at the tag `v2.5.1`, commit `d98c6c183c72d0f9aa66108721b2a27c04936df2`. Every citation below is at that commit. `harness-waking-2026-12-11.md` pinned `2e32fd96c02803ccbd13ab05908eff3fc628ccbe` and also called it 2.5.1; this note does not cite that commit |
| OpenCode binary | `opencode v2.5.1` (`opencode --version`) | `opencode-darwin-arm64.zip` from the v2.5.1 GitHub release, SHA-256 `f24bb17c7176a9064827b5098d953583aed4df89b01432ae99abfe3e6068e5ca`, which matches the release's `SHA256SUMS` |
| MCP SDK | `@modelcontextprotocol/server` 2.5.0 | Ripple's `node_modules`, the `mcpReq` type of a tool callback's context |

## 1. The session id a tool call carries

- OpenCode's MCP client adds `_meta: { "ai.opencode/sessionID": <session id> }` to every `tools/call` it makes for a session, and no `_meta` when it has no session ([oc] `packages/core/src/mcp/client.ts#L971-L979`). Only tool calls carry it: in the tag's source the key occurs in no other request of that client. In code, outside test files and the Rust client (`packages/cli-rs`), it occurs only there and in `packages/client/src/mcp.ts#L54`; the docs site's MCP page names it too.
- A session id is a string that starts with `ses` ([oc] `packages/schema/src/session-id.ts#L5-L11`), created as `"ses_" + descending()`. `descending()` returns 12 hexadecimal characters of time, then 14 characters of the 62 letters and digits `0-9A-Za-z`: 26 in all ([oc] `packages/schema/src/identifier.ts#L3-L4`, `#L16-L32`).
- A run of an automation uses `ses_<automation id>_<run>` ([oc] `packages/schema/src/automation.ts#L84`), whose automation id starts with `aut_` ([oc] `packages/schema/src/automation.ts#L10`): so `_` occurs after the prefix.
- The schema itself checks only the `ses` prefix, so an id made another way is not excluded by it. Inference: every id OpenCode's own code makes matches `^ses_[0-9A-Za-z_]+$`. The adapter accepts only that, at most 128 characters, since the id enters a URL path.

## 2. The API the adapter calls

### 2.1 The service file and authentication

- The registration file is `${XDG_STATE_HOME || ~/.local/state}/opencode/service.json`: an empty `XDG_STATE_HOME` counts as unset ([oc] `packages/client/src/service-probe.ts#L38-L45`). Its name is `service.json` for the `latest` channel ([oc] `packages/cli/src/services/service-config.ts#L51-L54`). Measured: the release binary wrote `service.json`.
- Its fields are `url`, `pid`, and optional `id`, `version` and `password` ([oc] `packages/client/src/service.ts#L45-L57`). The probe's file held all five, with mode `0600` (section 3).
- Requests authenticate with HTTP Basic, user `opencode` and the file's password, and with none when the file has no password ([oc] `packages/client/src/service-probe.ts#L52-L56`, `#L96-L102`). OpenCode's own client trusts a file only when `GET /api/info` answers with the file's `pid` (and its `version`, when the file names one) ([oc] `packages/client/src/service-probe.ts#L80-L83`). Measured: `GET /api/info` answered `{"version":"2.5.1","pid":<the file's pid>,…}`, and a request without credentials got `401`.
- The service listens on a fixed default port per channel, `0xc0de` (49374) for `latest` ([oc] `packages/cli/src/services/service-config.ts#L56-L68`), unless `opencode service set port <port>` sets another. Measured: an isolated service could not start while the operator's own service held 49374 ("Managed service port 49374 on 127.0.0.1 is already in use"), and started after `service set port`.
- The service is a detached process that inherits the environment of the client that starts it ([oc] `packages/client/src/service-contender.ts#L19-L29`). Inference: whoever starts the service decides its environment, which is why the probe and the real run start it themselves.

### 2.2 Is the session running, or waiting on a person?

- `GET /api/session/active` answers `{ "data": { "<sessionID>": { "type": "running" } } }`, and "Sessions missing from the result are idle" ([oc] `packages/protocol/src/groups/session.ts#L45-L47`, `#L266-L276`). Measured: `{"data":{}}` with both sessions idle; `{"data":{"ses_…":{"type":"running"}}}` a moment after a prompt.
- `GET /api/session/:sessionID/permission` answers `{ "data": [ …pending permission requests ] }` ([oc] `packages/protocol/src/groups/permission.ts#L118-L129`); `GET /api/session/:sessionID/form` answers `{ "data": [ …pending forms ] }` ([oc] `packages/protocol/src/groups/session.ts#L853-L866`). Measured: `{"data":[]}` for each, on an idle session; an unknown session id got `404` with `"_tag":"SessionNotFoundError"`.

### 2.3 Starting a turn

- `POST /api/session/:sessionID/prompt` takes the prompt's fields with an optional `id`, `metadata`, `delivery` and `resume`, answers `{ "data": <the inbox item> }`, and fails with a conflict, an invalid request, session not found or a skill load error ([oc] `packages/protocol/src/groups/session.ts#L383-L414`). It "Returns once the message is queued, not when the agent finishes" (same lines).
- `delivery` is `steer` or `queue`: "steer delivers before the agent's next model call, even mid-work. queue waits until the agent finishes its current work, then delivers one queued item at a time. Sending defaults to steer." ([oc] `packages/schema/src/session-inbox.ts#L11-L15`). So the adapter sends `queue`, never relying on the default.
- The session's location comes from the session itself, through the route's middleware ([oc] `packages/protocol/src/groups/session.ts#L405`, `packages/server/src/middleware/session-location.ts`): no directory header.
- Measured: a POST with `{"text":"…","delivery":"queue"}` to an idle session answered `200` with `"type":"user"` and `"delivery":"queue"`, started a turn, and the turn ended with one `session.execution.succeeded` event.

### 2.4 The end of a turn

- `GET /api/event` is a server-sent event stream, filtered by repeated `types=` query values, "plus the initial server.connected event" ([oc] `packages/protocol/src/groups/event.ts#L46-L61`, `#L69-L81`). It is "Volatile by contract: a slow consumer overflows and fails the stream, and events during disconnection are missed" (`#L77`).
- The server merges a `: heartbeat` comment every 15 seconds into the stream ([oc] `packages/server/src/handlers/event.ts#L28-L30`).
- A turn ends with `session.execution.succeeded`, `session.execution.failed` or `session.execution.interrupted`, each with `data.sessionID` ([oc] `packages/schema/src/session-event.ts#L29-L31`, `#L244-L264`).
- Measured with `types=` set to the three turn-end types: first `data: {"id":"evt_…","type":"server.connected","data":{"stream":"…"}}`, then `: heartbeat` comments, and after the prompt of section 2.3 `data: {"id":"evt_…","type":"session.execution.succeeded","data":{"sessionID":"ses_…"},…}`.

### 2.5 Not used

- `POST /api/experimental/session/:sessionID/wait` returns when the session stops running, at once when idle; "Experimental: may change without compatibility guarantees" ([oc] `packages/protocol/src/groups/session.ts#L531-L543`). ADR 0037 says why the stream is used instead.
- `GET /api/session/:sessionID/message` lists a session's messages ([oc] `packages/protocol/src/groups/message.ts#L102-L112`); the real run counts the pointers it received there. A user message holds its text at the top level, as `text` ([oc] `packages/schema/src/session-message.ts#L77-L85`). The route's `order` is optional and has no stated default ([oc] `packages/protocol/src/groups/message.ts#L29-L30`). Measured: a list whose items carry `type` `user`, `assistant` or `idle`, newest first; the real run sorts by time and relies on no order.

## 3. The probe: two agents, one shared service

**Setup.** One run folder under the main checkout's `dist/harnesses/opencode/runs/` (written `<run>` below). The isolated OpenCode 2.5.1 binary; never the operator's install (2.4.1). One `ripple serve` built from this branch, with its data in `<run>/ripple-data`. A `ripple.toml` with two agents, `agent-a` and `agent-b`, each `harness = "opencode"` with `mcp_config` in its own workspace (`<run>/ws-a/opencode.json`, `<run>/ws-b/opencode.json`), and `ripple apply`, which wrote each file with the agent's literal token:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": { "servers": { "ripple": { "type": "remote", "url": "http://127.0.0.1:<port>/mcp",
    "headers": { "Authorization": "Bearer <redacted>" } } } }
}
```

Every process of the run (the daemon, `apply`, the service, both sessions) got the same minimal environment: `env -i` with `PATH`, `LANG`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `TMPDIR`, `HOME=<run>/home`, `XDG_STATE_HOME`, `XDG_DATA_HOME`, `XDG_CONFIG_HOME` and `XDG_CACHE_HOME` under `<run>`, and `OPENCODE_DISABLE_CLAUDE_CODE=1`; the data folder held only a link to the operator's OpenCode `auth.json`, as `scripts/headless-harnesses.ts` links it. The run started the shared service itself (`opencode service set port <port>`, then `opencode service start`), then ran `opencode run --auto --model github-copilot/claude-sonnet-5.5 --title "probe <agent>" "<prompt>"` from each workspace at once, without `--standalone`, so both sessions were created on that service. Each prompt asked the agent to call Ripple's `send` once, with a note to the other agent.

**Two runs.** Run 1 placed both workspaces inside one git project (the main checkout's): OpenCode gave both sessions one `projectID` with different `subpath`s. Run 2 made each workspace a git repository of its own: two `projectID`s. Both are reported; run 2 is the shape of the real run.

**Preconditions, each asserted before the sessions started.** Run 1 passed the same checks (service.json pid 53740, answered by `GET /api/info`; RIPPLE_TOKEN in the service's environment: 0; the service's environment names the run's HOME and XDG_STATE_HOME). Run 2's output:

```
HOME=<run>/home
XDG_STATE_HOME=<run>/state
XDG_DATA_HOME=<run>/data
XDG_CONFIG_HOME=<run>/config
XDG_CACHE_HOME=<run>/cache
RIPPLE_* in the run's environment: 0
-rw------- … <run>/state/opencode/service.json
--- precondition: service.json pid=54679 url=http://127.0.0.1:7594; GET /api/info pid:
54679 2.5.1
RIPPLE_TOKEN in the service's environment: 0
service env names the run's HOME: 1
service env names the run's XDG_STATE_HOME: 1
```

The `RIPPLE_TOKEN` line counts the name's occurrences in `ps -E -p <pid> -o command=`; the environment itself was never printed.

**Both sessions on the one service** (`GET /api/session`, after the turns; the service's pid was still 54679):

| Session | Title | Location | projectID (run 2) |
| --- | --- | --- | --- |
| `ses_d9388a1c9ffe7foWETbFrVBbEo` | probe agent-a | `<run>/ws-a` | `1a464006…` |
| `ses_d9388a1c8ffeGaAo43WZkO0IMF` | probe agent-b | `<run>/ws-b` | `69216818…` |

Each session's transcript names only its own session id and holds one `ripple.send` call.

**Verdict: pass, in both runs** (run 1's inbox output was not kept; run 2's is below). Ripple's own record, read by the operator (`ripple inspect inbox`), run 2:

```
inbox of agent-a:
ID                        SENT AT                   FROM     KIND  STATE   CONVERSATION
msg_0nybjekgvjzv9bs4832a  2026-12-12T22:54:55.081Z  agent-b  note  unread  msg_0nybjekgvjzv9bs4832a
inbox of agent-b:
ID                        SENT AT                   FROM     KIND  STATE   CONVERSATION
msg_6ypwgc37y4ssnk0grrf6  2026-12-12T22:54:55.083Z  agent-a  note  unread  msg_6ypwgc37y4ssnk0grrf6
```

Two messages, whose senders are the two agents, each sent from its own session (agent-a's transcript returned `msg_6ypw…`, agent-b's `msg_0nyb…`). So the shared service loads each workspace's `opencode.json`, and each session reaches Ripple with its own workspace's token. The literal token `ripple apply` writes served; the `{file:...}` form was not needed, and `ripple apply` needs no change.

After the run, the service was stopped with `opencode service stop` and the daemons with SIGTERM; no process's environment named a run folder (`ps -E -ax`).

## 4. What the first real run found

The first attempt of the real run (`docs/evidence/opencode-wake/`) woke the builder each time and never woke the coordinator. Ripple recorded no failure. A daemon with debug lines, against the same service and sessions, showed every tool call of the coordinator's session carrying `{"ai.opencode/sessionID":"ses_…","progressToken":…}`, and a note to the coordinator then woke it. The cause was the run's own script: it read the conversation every 3 seconds through the coordinator's token, and each of those tool calls carried no session, so it cleared the coordinator's hint, as ADR 0037's "the latest tool call decides" says. The script now reads the conversation through the operator API. Inference: any client that calls a Ripple tool with an agent's token from outside that agent's OpenCode session stops its waking until the session's next tool call; ADR 0037 names it.

## Unverified

- Whether a session waiting on a permission prompt or a form is listed in `session.active`. The adapter treats a pending permission or form as blocked either way.
- Whether OpenCode's MCP client sends `_meta` on a tool call made for a subagent's child session with the child's id or the parent's; the adapter records whatever valid id the call carries.
- How long the service keeps an idle `GET /api/event` connection open beyond the heartbeats: only about 40 seconds were watched.

## Sources (all read 2026-12-12)

- `[oc]`: https://github.com/anomalyco/opencode/blob/d98c6c183c72d0f9aa66108721b2a27c04936df2/ followed by the path and lines given.
- The OpenCode v2.5.1 release: https://github.com/anomalyco/opencode/releases/tag/v2.5.1 (`opencode-darwin-arm64.zip`, `SHA256SUMS`).
- `harness-waking-2026-12-11.md`, sections 2.3 and 3, in this folder.
