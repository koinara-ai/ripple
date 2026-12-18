# Three harness setup claims: Claude Code's tool timeout, OpenCode's header and OAuth, Codex's sandbox

All probes ran on **2026-12-18**, for issue #5, on macOS. A probe used a stub MCP server (a Bun script of about 30 lines that answers `initialize`, `tools/list` and one tool, `nap`, which sleeps a given number of seconds, and logs every request with its time and whether an `Authorization` header came with it). No probe touched a Ripple daemon or the operator's own harness setup: each session started from `env -i` with an allowlist of variables, and OpenCode and Codex got their own `HOME`, `XDG_*` and `CODEX_HOME` folders. "Inference" marks a conclusion drawn from a result, not something a source says. What no probe or source settles is under "Unverified".

## Versions

| Source | Version |
| --- | --- |
| Claude Code | 2.1.352, the installed `claude`, `-p` with `--mcp-config`, `--strict-mcp-config`, `--setting-sources project,local` |
| OpenCode | v2.5.1, the release binary of the isolated install under `dist/harnesses/opencode/bin`, `run --standalone` |
| Codex | codex-cli 0.139.0 (`codex sandbox`, `codex exec`); source `openai/codex` at the tag `rust-v0.139.0`, commit `a7dff904308535e965aee87680c1fc5ef1d19eec` |

## 1. `MCP_TOOL_TIMEOUT` (milliseconds) raises Claude Code's tool-call limit

Claim: Claude Code cancels an MCP tool call after 60 seconds, and `MCP_TOOL_TIMEOUT`, in milliseconds, raises that.

| Environment | `nap` | Result |
| --- | --- | --- |
| none | 75 s | the stub saw the client abort the request 60 s after the call started; the tool result was "The operation timed out." |
| `MCP_TOOL_TIMEOUT=120000` | 75 s | the call finished; the tool result was "slept 75" |
| `MCP_TOOL_TIMEOUT=30000` | 45 s | aborted 30 s after the call started: "sent no response or progress for 30s; aborting" |
| `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT=120000` | 75 s | aborted at 60 s, as with no variable |

- 120000 let a 75-second call finish and 30000 cut a 45-second call at 30 seconds, so the unit is milliseconds, and the variable lowers the limit as well as raising it.
- Claude Code's variable reference says: "`MCP_TOOL_TIMEOUT`: Timeout in milliseconds for MCP tool execution (default: 100000000, about 28 hours). For an HTTP, SSE, or claude.ai connector server, each request also times out after 60 seconds by default; set this variable, or the per-server `timeout`, above 60000 to rai…" (https://code.claude.com/docs/en/env-vars, read 2026-12-18; the sentence goes on, and the excerpt read stops there). The per-server `timeout` field of the MCP configuration is the vendor's other way.
- The idle timeout variable does not raise the 60-second limit.

## 2. OpenCode with a static header, and `opencode mcp add … --header`

Claim: with a static header OpenCode starts no OAuth, and `opencode mcp add … --header` writes the same entry as the guide's `opencode.json`. ADR 0002 instead said the setup docs must show `oauth: false`.

- `opencode mcp add ripple --url http://127.0.0.1:<port>/mcp --header "Authorization=Bearer <token>"`, run in an empty workspace, printed `MCP server "ripple" added to <workspace>/opencode.json` and wrote exactly `{"mcp":{"servers":{"ripple":{"type":"remote","url":"…","headers":{"Authorization":"Bearer …"}}}}}` (pretty-printed). That is the guide's entry. `--global` writes the global config instead.
- `opencode run --standalone` against a stub that answers `401` without the right token:

| Entry | Requests the stub saw |
| --- | --- |
| header with the right token | 6 authenticated POSTs and 2 authenticated GETs; no other path |
| the same plus `"oauth": false` | the same |
| header with a wrong token | 1 authenticated POST (refused); no other path |
| the same plus `"oauth": false` | the same |
| no header | 1 POST without credentials; no other path |

- No request for a `.well-known` path came in any of these runs, so `oauth: false` changed nothing visible. OpenCode's MCP page says "Remote servers use OAuth by default" and "Use `oauth: false` only when the server exclusively uses an API key or another header credential" (https://opencode.ai/docs/mcp-servers/, read 2026-12-18). Inference: with a header, the setting is a safeguard the vendor recommends, not something Ripple's setup needs; the probe did not reach a server whose `401` carries OAuth metadata, which is where the default would matter.

## 3. Codex and its sandbox

Claim: Codex's default sandbox blocks loopback connections from the shell, but MCP calls run outside the sandbox.

- **The shell is blocked.** `codex sandbox -- curl http://127.0.0.1:<port>/mcp` against the stub, under the default policy, `sandbox_mode="workspace-write"` and `"read-only"`: `curl: (7) Failed to connect … Couldn't connect to server`, and the stub saw no request. Under `sandbox_mode="danger-full-access"` the same command got `202`. This ran the sandbox command, not a model turn that chose to run a shell command.
- **Codex's own MCP client is not blocked.** A `codex exec --sandbox read-only` session with `[mcp_servers.stub]` (`url`, `http_headers`) in an isolated `CODEX_HOME` sent three authenticated POSTs to the loopback stub (the stub logs a method and a header, not a body, so which MCP requests they were is inferred: the handshake and the tool listing) while its shell sandbox was read-only. The turn then failed with `401 Unauthorized` from the model provider, because the isolated home held no login, so **no `tools/call` ran**.
- Source: for a `StreamableHttp` server, `codex-rs/codex-mcp/src/rmcp_client.rs` builds the client in Codex's own process, with `ReqwestHttpClient` or the environment's HTTP client (lines 629-657). The sandbox state reaches an MCP server only as request `_meta` when the server advertises `codex/sandbox-state-meta` (`codex-mcp/src/rmcp_client.rs#L69-L71`, `core/src/mcp_tool_call.rs#L701-L735`).
- The vendor's page says "By default, the agent runs with network access turned off. Locally, Codex uses an OS-enforced sandbox that limits access to files and network resources" (https://developers.openai.com/codex/agent-approvals-security, read 2026-12-18).
- Inference: the sandbox wraps the commands Codex runs for the model, and the MCP connection is the Codex process's own, so an HTTP MCP server on loopback is reachable under the default sandbox. "Outside the sandbox" is a loose way to say it; the page does not use it.

## Unverified

- That a `tools/call` from Codex reaches loopback under the default sandbox: no isolated Codex login was available, and the operator's was not copied.
- OpenCode's behavior against a server whose `401` carries OAuth metadata (`WWW-Authenticate` with a resource metadata URL).
- Whether the `MCP_TOOL_TIMEOUT` default of 60 seconds for HTTP servers holds for versions other than 2.1.352.
