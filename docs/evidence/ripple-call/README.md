# Real run: `ripple call agents` in a Claude Code `SessionStart` hook

Run on 2026-12-13. Outcome: **passed**, with one finding the docs now carry: the hook runs `ripple call agents` and exits 0, 1, 2 and 3 as the command line reference says, and the model names the agent and the daemon version the hook reported once the hook prints a line of text before the JSON. A hook that prints the JSON alone gives the model nothing, as Claude Code's hooks reference leads one to expect: it adds only plain-text stdout to the context (see "The finding"). Every token and home path below is a placeholder.

## Versions

- ripple: 0.7.0, built from this branch with `bun run build` (`ripple call` ships in the next release)
- Claude Code: 2.1.346
- macOS 26.5

## Setup

The run is one script, kept outside the repository, that uses `scripts/headless-harnesses.ts` (`startSession`, `finishSession`, whose `sessionEnvironment` gives each session the allowlisted environment) and `scripts/ripple-daemon.ts`:

```sh
<worktree>/dist/ripple serve --port 0 --data-dir <scratch>/data    # mode 0700, with RIPPLE_DEBUG=1
RIPPLE_DATA_DIR=<scratch>/data RIPPLE_PORT=<port> <worktree>/dist/ripple agent add builder
```

A throwaway local plugin, not Ripple's, at `<scratch>/plugin`:

```json title=".claude-plugin/plugin.json"
{ "name": "call-probe", "version": "0.0.0", "description": "Throwaway plugin of the #144 real run" }
```

```json title="hooks/hooks.json"
{ "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "<ripple> call agents" }] }] } }
```

Rows 1 to 3 ran twice: with that command, and with `printf 'Ripple session-start check: '; <ripple> call agents`, where `<ripple>` is `<worktree>/dist/ripple`.

**Isolation.** Claude Code needs its operator's sign-in, and a session with `HOME` at a scratch folder answered `Not logged in · Please run /login`. So, as in [the plugin run](../plugin/README.md), `HOME` was the operator's, for the sign-in only, and every session ran with:

```sh
claude -p '<prompt>' --setting-sources project,local --plugin-dir <scratch>/plugin \
  --strict-mcp-config --output-format stream-json --verbose --include-hook-events \
  --no-session-persistence
```

- `--setting-sources project,local`: none of the operator's user settings, plugins or hooks; `--strict-mcp-config` with no `--mcp-config`: no MCP server (the transcripts' `mcp_servers` is `[]`).
- `CLAUDE_CODE_PLUGIN_CACHE_DIR=<scratch>/plugin-cache`, empty at the start.
- The working folder `<scratch>/workspace` is outside every repository: the script asserted that `git rev-parse --show-toplevel` fails there (with `GIT_CEILING_DIRECTORIES` above it) and that it has no `.claude/settings.json`.
- The environment beyond the allowlist: `RIPPLE_TOKEN=<builder token>`, `RIPPLE_PORT=<port>`, `RIPPLE_DATA_DIR` and `RIPPLE_DEBUG` empty, `XDG_DATA_HOME`, `XDG_STATE_HOME` and `XDG_CACHE_HOME` at `<scratch>/xdg`, and `HERDR_PANE_ID`, `HERDR_SOCKET_PATH` and `CLAUDE_CODE_MESSAGING_SOCKET` empty.

The prompt, the same for each session: `Without using any tool, answer in one line: which Ripple agent name and which daemon version did the session-start hook report? If no hook output reached you, say so.`

Every transcript holds exactly one `hook_started` and one `hook_response` event, both `SessionStart:startup`, the throwaway plugin's: no user or project hook of the operator ran. Its `init` event lists `call-probe@inline` and Claude Code's built-in plugins only.

## Runs

| Row | Hook command | Hook exit | The model's answer |
| --- | --- | --- | --- |
| 1. valid token | `<ripple> call agents` | `0` | "No session-start hook output reached me, so I can't tell you a Ripple agent name or daemon version." |
| 1. valid token | `printf …; <ripple> call agents` | `0` | "The session-start hook reported Ripple agent name **builder** and daemon version **0.7.0**." |
| 2. token rotated before the session | either | `1` | "No session-start hook output reached me, …" |
| 3. daemon stopped | either | `3` | "No session-start hook output reached me, …" |
| 4. no token: `RIPPLE_TOKEN` empty | `printf …; <ripple> call agents` | `2` | "No session-start hook output reached me, …" |

**Row 1, the hook's result** (`hook_response`, bare command): `"exit_code":0,"outcome":"success"`, and its stdout, the result of `agents`:

```json
{"you":"builder","version":"0.7.0","now":"2026-12-13T18:16:58.539Z","agents":[{"name":"builder","status":"active","last_seen_at":"2026-12-13T18:16:58.529Z","waiting":false}]}
```

**Row 2, a rotated token:** `"exit_code":1,"outcome":"error"`, with the refusal on stdout and its line on stderr:

```text
stdout: {"error":{"code":"token_invalid","message":"Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon."}}
stderr: Ripple refused agents: token_invalid: Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.
```

The daemon's log, with `RIPPLE_DEBUG=1`: `ripple: refused 401 /mcp token_invalid`, once per session.

**Row 3, the daemon stopped:** `"exit_code":3,"outcome":"error"`, stdout empty, and on stderr:

```text
Cannot reach the Ripple daemon at http://127.0.0.1:<port>. Start it with ripple serve.
```

**Row 4, no token** (run once more after the others, the same day, same versions and setup, with `RIPPLE_TOKEN` empty): `"exit_code":2,"outcome":"error"`, stdout `Ripple session-start check: `, and on stderr:

```text
ripple call needs an agent token: set RIPPLE_TOKEN or pass --token-file <path>.
```

**What Claude Code did with a failing hook.** For exit 1, 2 and 3 it started the session anyway, and each `claude -p` exited 0. The hook's stderr appears only in the `hook_response` event (its `stderr` and `output` fields), never in the model's context: the model answered that no hook output reached it. Claude Code's own stderr log was empty in every session.

**The finding.** With a valid token, the bare command's output never reached the model, while the same output after a line of text did. Claude Code's hooks reference (<https://code.claude.com/docs/en/hooks>, read 2026-12-13) explains it, under "Exit code 0": "your stdout counts as JSON output only when you print one JSON object, on one line or several, with nothing around it but whitespace", and for `SessionStart`, "Claude Code adds plain-text stdout as context that Claude can see and act on". Inference: `ripple call agents` alone prints one JSON object, which Claude Code reads as its own hook output, with no field it acts on. `ripple call` keeps its JSON-only stdout, which scripts parse; [Call the tools from your own code](../../../website/src/content/docs/guides/call-the-tools-from-your-own-code.md) gives the hook with the line of text, and ADR 0045 records it.

No transcript or log of the run holds a token (`rpl_` occurs in none of them).
