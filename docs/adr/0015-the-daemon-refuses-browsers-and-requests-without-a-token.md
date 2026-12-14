# The daemon refuses browsers and every request without a valid token

The daemon serves one OS user on one machine. It trusts that user and every process the user runs, as ADR 0002 already does for agents. It keeps out three kinds of caller: other machines, web pages open in the user's browser, and other OS users of the same machine. Other machines never reach a loopback listener. A web page can make the browser send requests to `127.0.0.1`, or, through DNS rebinding, to a host name of its own that resolves there, so the daemon refuses every request a browser could have made. Another OS user can connect to the same loopback port, so every request must carry a secret that only the daemon's user can read: an agent token on `/mcp`, the operator token on `/operator/` (ADR 0016).

- **Listener.** `127.0.0.1` only, on every OS. This version has no option to listen anywhere else.
- **Order.** For every request on the listener, before its body is read: the `Host` check, the `Origin` check, the path, then the credential that the path takes. A refusal ends the request at the first check that fails.
- **Host.** The hostname in `Host` must be `127.0.0.1`, `localhost` or `[::1]`, on any port: the SDK's `hostHeaderValidationResponse` with `localhostAllowedHostnames()`. Anything else, or no `Host`, gets `403` with the SDK's JSON-RPC error body (code `-32000`, message `Invalid Host: <hostname>`). A rebinding page reaches the daemon only under its own host name, so checking the port would add nothing, and port 0 makes the port vary.
- **Origin.** A request that carries an `Origin` header, `null` included, gets `403` with the SDK's body (`Invalid Origin: <hostname>`): `originValidationResponse` with an empty allowlist. A request without `Origin` passes. Ripple serves no web page and sends no CORS headers, so no browser can be its client, and a request with an `Origin` comes from a page.
- **Paths.** `/mcp` and everything under `/operator/` take a credential. Every other path gets `404` with no body. That includes `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`: Ripple has no OAuth, and the `404` tells an OAuth-capable client so.
- **Agent token on `/mcp`.** Every request on `/mcp` needs one, whatever its HTTP method or MCP method: `server/discover`, `initialize`, `tools/list` and `subscriptions/listen` too. A value not shaped `rpl_` plus 43 base64url characters is refused without a store lookup. Otherwise the daemon hashes it with SHA-256 and looks up the active agent whose current token has that hash. The MCP endpoint then hands that agent to the tool handlers.
- **Refusals on `/mcp`.** Both are `401`, with a JSON-RPC error body (`id: null`, code `-32001`) whose `error.data.code` is stable and whose `error.message` is short, because Claude Code shows the model only the first 130 or so characters of it:

  | Case | `WWW-Authenticate` | `data.code` | `message` |
  | --- | --- | --- | --- |
  | No `Authorization` header, or one that is not `Bearer <token>` | `Bearer realm="ripple"` | `token_missing` | `Ripple needs this agent's token in the header Authorization: Bearer <token>.` |
  | Any other token: unknown, malformed, rotated, of a removed agent, of another daemon, or the operator token | `Bearer realm="ripple", error="invalid_token", error_description="<message>"` | `token_invalid` | `Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.` |

  The daemon keeps only each agent's current hash (ADR 0016), so it cannot tell a rotated token from one it never issued, and does not try. A wait whose agent's token is rotated, or whose agent is removed, while it waits ends with `token_invalid` too (ADR 0008). (Amended: so does every tool that writes, when the rotation or removal commits after its request was authenticated; see ADR 0017's amendment.)
- **What a caller without a token learns:** that a Ripple daemon listens on the port, from the realm, and that `/mcp` and `/operator/` exist. Nothing else: no tool, no server name, version or instructions, no agent name, no operator route.
- **Logs.** The daemon logs each refusal on stderr with its status, path and code. It never logs a token, a hash or a request body. (Amended: every line goes through one writer, which writes each control and bidi character and U+2028/U+2029 as its `\uXXXX` escape and cuts the line at 2,000 characters, so each line stays one line of the daemon's own, whatever text an agent, a hook or a peer chose, and drives no terminal; a Biome rule refuses any other write to stderr in the daemon's source. The MCP endpoint logs a fixed line for a request it refuses: the SDK's message can quote a header it rejected, and JSON.parse quotes the word it stopped at.)
- **No rate limit.** A token holds 256 random bits, so guessing one is hopeless.

Measured on 2026-12-11 with real headless sessions against a probe that answered as above (Bun 1.4.5, `@modelcontextprotocol/server` 2.5.0). Each harness had one server with a valid token and one with a bad token, and the probe revoked the valid token after its first tool call:

- Claude Code 2.1.345 and OpenCode 2.4.1 sent no `Origin` header, and `Host: 127.0.0.1:<port>`. Bun's `fetch`, which the CLI and the SDK client in the tests use, sends no `Origin` either.
- After a `401`, neither asked for any `/.well-known/` path or started OAuth, although OpenCode had no `oauth` setting.
- At connect, Claude Code reported the bad-token server as `AUTH_HEADER_REJECTED (HTTP 401)` and showed the model the start of Ripple's message. OpenCode loaded no tools from it and said nothing.
- After the revocation, the next call reached the model as `MCP server "ripple" rejected the Authorization header in its config (update it, then run /mcp to reconnect)` in Claude Code, and as `MCP tool "agents" on server "ripple" failed: Unauthorized` in OpenCode.

## Considered Options

- **Discovery without a token, with refusals as tool errors:** the model would read Ripple's own words on every refusal, and a bad token would never look like an OAuth problem to a harness. But any local process, other OS users included, could list the tools and read the server instructions, and the measured `401` messages already name the cause. The skill tells an agent whose `ripple` tools are missing or refused to tell its operator.
- **`403` for a bad token:** RFC 6750 keeps `403` for a valid token that lacks scope, and goose falls back to OAuth on `403` as well as `401`.
- **The SDK's `requireBearerAuth`:** it is built for OAuth access tokens and refuses a token without an expiry time. Agent tokens never expire (ADR 0002).
- **Allowing local origins**, the SDK's `localhostAllowedOrigins()`: it lets a page from any local development server through the check, and wins no client, because without CORS headers a browser cannot use the daemon anyway.
- **A listen address option** (`--host`) for containers or other machines: a listener beyond loopback needs TLS and a credential built for a network, which belong to the later deployment over several machines.
- **No token on loopback**, as many local model servers do: any OS user of the machine would act as any agent.

## Consequences

- A token rotated while its harness runs makes Claude Code mark the `ripple` server as needing authentication. The session loses its Ripple tools until the operator puts the new token in the header and reconnects with `/mcp`. OpenCode keeps the tools and fails each call with `Unauthorized`.
- Another OS user can listen on port 7475 while the daemon is down, and collect the agent tokens that harnesses send there. Those tokens work again once the daemon is back. On a machine shared with other users, the setup docs tell the operator to run the daemon as a user service, so that the port is never free. A Unix socket would close this gap, but most harnesses cannot speak HTTP over one.
- goose was not run. Its source tries OAuth after a `401` or `403` at connect. Discovery finds no metadata, because those paths answer `404`, so the attempt fails and the `401` stands.
- A `subscriptions/listen` stream opened before a rotation stays open, because a request is authenticated when it arrives. Ripple writes nothing to that stream in this version.
- A later browser client, such as a page the daemon serves itself, needs its own origin allowed and CORS answers.
- Wire format and versioning keeps `token_missing` and `token_invalid` in its catalogue of refusal codes, and any version check it adds runs on authenticated requests.
