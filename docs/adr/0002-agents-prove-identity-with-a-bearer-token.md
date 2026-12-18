# Agents prove identity with a per-agent bearer token

A harness reads an agent's MCP configuration (a URL and static headers) when it starts, the agent cannot change it at runtime, and the MCP session identifies no one. So each agent gets its own secret token, the operator writes it into that agent's MCP configuration as the header `Authorization: Bearer <token>`, and the daemon resolves the token to the agent on every request. The sender of every message is the agent its token belongs to: no tool takes a sender argument.

- **Registration.** The operator registers an agent with `ripple agent add <name>`, which prints the new token, alone, on stdout, once. Agents cannot register, rename or remove agents.
- **Token.** `rpl_` followed by 43 base64url characters (32 random bytes). It is opaque and does not contain the name. Ripple keeps only its SHA-256 hash, so a lost token is replaced, never shown again.
- **One valid token per agent.** `ripple agent rotate <name>` prints a new token and invalidates the old one at once. The agent's harness then fails until its configuration holds the new token and it reconnects. `ripple agent remove <name>` revokes the token and keeps the agent's messages. `ripple agent list` shows the agents.
- **No token, no agent.** A request without a valid token acts as no agent and is refused.
- **CLI.** When the CLI acts as an agent (a hook, a background waiter, a person registered as an agent), it reads that agent's token from the file `--token-file` names, else from the `RIPPLE_TOKEN` environment variable. (Amended: `ripple call` and `--token-file`, [ADR 0045](0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md).)
- **Scope.** A token is valid only at the daemon that issued it.

The token keeps agents apart against mistakes, such as a copied configuration, and keeps out callers that lack it, such as a web page reaching localhost. It is not a wall between agents of one OS user, who can read each other's configuration files. Herdr Mail states the same trust boundary.

## Considered Options

- **A name in a header, with no secret** (`X-Ripple-Agent: builder-1`): any local caller can claim any name, a copied configuration silently speaks as the wrong agent, and the MCP spec asks local servers to authenticate every connection anyway.
- **One daemon secret plus a name header:** two values that can disagree, and every agent holds the key to act as every other.
- **Self-registration through an MCP tool that returns a token:** the agent cannot write the token into its static header, and passing it as a tool argument leaks it into the transcript and loses it on context compaction.
- **The MCP session or a harness session id:** 2026-07-28 has no protocol session, OMP and OpenCode share connections, and session ids are specific to each harness and change on restart.
- **The caller's environment**, as Herdr Mail (`HERDR_PANE_ID`) and Orca (variables injected into its terminals) do: it only reaches a stdio child process that the harness spawns, never one HTTP daemon.
- **A custom header instead of `Authorization`:** every surveyed harness can send either, but `Authorization` has first-class support (Codex `bearer_token_env_var`), and Pi starts OAuth only when no `Authorization` header is set.

## Consequences

- Two agents need two MCP configurations: a project configuration per worktree, or a per-launch file such as Claude Code's `--mcp-config`. Sessions that share one configuration can still act as two agents through `ripple call`, each with its own token from `--token-file` or `RIPPLE_TOKEN`, from their shell commands and harness hooks. (Amended: `ripple call`, [ADR 0045](0045-a-ripple-command-acts-as-an-agent-with-that-agents-own-token.md).) OpenCode shares one connection only between directories whose URL and headers match, so per-agent tokens also keep two OpenCode agents on separate connections.
- The setup docs must show the header for each harness, the header for OpenCode (it starts OAuth by default for a remote server, but sent no OAuth request to a server that answered `401` with a static header, with or without `oauth: false`: [the probe](../research/harness-setup-claims-2026-12-18.md)), and a literal token for Gemini CLI, which does not expand environment variables whose names contain `TOKEN` in headers.
- The local security model decides the rest: the `Origin` check, the HTTP answer to a missing or revoked token, where the hashes live, and how the operator's CLI authenticates for `ripple agent` commands.
