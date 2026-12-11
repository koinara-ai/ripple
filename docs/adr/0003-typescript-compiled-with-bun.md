# Ripple is written in TypeScript and compiled with Bun

Ripple is one TypeScript code base, built with `bun build --compile` into one self-contained binary per OS and architecture. Go and TypeScript on Bun both meet every standing constraint: a binary with no runtime on the host, MCP over Streamable HTTP for both protocol eras on one endpoint, embedded SQL storage without native addons, and blocking `wait` calls held open while agents connect and disconnect. Go is the leaner runtime. TypeScript keeps the repo's guides and dev skills, which already assume it, and lets Ripple read and copy code from Orca's messaging, the brief's functional model. The evidence is that close, so the maintainer's stated preference for TypeScript on Bun decides.

- **Runtime.** Bun 1.4.5 or later. Bun 1.3 is excluded: in the same disconnect storm its memory grew to about 790 MB, against at most 67 MB on 1.4.5, and Bun reports its disconnect crashes ([#15281](https://github.com/oven-sh/bun/issues/15281)) fixed from 1.4.0.
- **MCP.** The official SDK, `@modelcontextprotocol/server` v2, through `createMcpHandler` on `Bun.serve`. Its default posture serves 2026-07-28 and stateless 2025-era traffic (`initialize`, `tools/list`, `tools/call`) on one endpoint, with no session and no GET stream.
- **Storage.** SQLite through `bun:sqlite`, which is built into the runtime and works inside the compiled binary. On macOS it is the system SQLite, so the version differs by OS.
- **Long requests.** The MCP route disables Bun's idle timeout for each authenticated request (`server.timeout(req, 0)`). With Bun's 10 s default, 2025-era `wait` calls were cut at about 12 s. (Amended: the timeout is turned off only after the agent's token is accepted, so a refused request keeps Bun's default.)
- **Bun stays at the edge.** `Bun.*` and `bun:*` APIs appear only in infrastructure adapters. The domain and application layers are plain TypeScript, so a later change of runtime does not reach them.

Measured on Bun 1.4.5 with the compiled binary: a 25 s `wait` completed in the 2026-07-28 era, through the SDK client at 2025-11-25, and through a raw 2025-06-18 client; a `send` from one era woke a `wait` in the other; and 12,600 `wait` calls, about 11,300 of them abandoned mid-wait, left the daemon running with no waiter left behind. Method and numbers are in [Implementation language](https://github.com/ivanzamarro/ripple/issues/9).

## Considered Options

- **Go**, with the official go-sdk or mcp-go and the pure-Go `modernc.org/sqlite`: the better runtime on paper. Real Go MCP and SQLite servers ship at about 29 to 34 MB, against Bun's 85 to 110 MiB. Go cross-compiles every target with its own toolchain, its HTTP server cuts no idle request, and its SDK has kept a stable v1 API since 2025-09. None of that changes what v1 can do on one machine with a few dozen agents, while Bun's gaps are closed by the configuration above. Choosing Go means rewriting the TypeScript guides and skills, and it reduces Orca to ideas. Herdr Mail's Go code adds little: ADRs 0001 and 0002 reject its identity and addressing, and its store design ports as ideas. The official Go SDK's split between stateless and stateful modes did not count against Go: agents pull and wait through tool calls, and no harness shows server push to the model by default.
- **Rust**, with rmcp and rusqlite: rejected. Bundled SQLite puts a C toolchain into every cross-build, rmcp shipped three major versions in 2026, and the daemon needs nothing that Go or TypeScript lacks.

## Consequences

- Release binaries are large: 85 to 110 MiB raw and 39 to 52 MiB gzipped per target on Bun 1.4.5, all but about 0.5 MB of it the Bun runtime. Startup is about 32 ms to the first HTTP answer, cheap enough for a CLI called from hooks.
- Code that imports `bun:sqlite` runs only on Bun, so the tests run on the Bun runtime.
- Bun 1.4.5 still holds back the end of a streamed response's headers until its first write ([#48449](https://github.com/oven-sh/bun/issues/48449)). The SDK answers 2025-era requests with SSE, so a 2025-era `wait` gets its full headers at the first keep-alive, 15 s by default, or with its result.
- Push to 2025-era clients, if a later decision wants it, needs the SDK's documented `isLegacyRequest` route to a sessionful transport, plus an initial SSE comment on its GET stream while #48449 stays open.
- `createMcpHandler` does no Host or Origin validation. The daemon adds it with the SDK's `hostHeaderValidationResponse` and `originValidationResponse`.
