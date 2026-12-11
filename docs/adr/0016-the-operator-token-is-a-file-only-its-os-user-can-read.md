# The operator token is a file that only the daemon's OS user can read

The CLI is an HTTP client of the daemon (ADR 0013), so a request to `/operator/` must prove that it comes from the operator: never from an agent, whose token must never open `/operator/`, and never from another OS user of the machine, who can reach the same loopback port (ADR 0015). On one machine the OS already draws that line around a user's files. So the daemon makes a new operator token each time it starts and writes it to a file in its data directory that only its OS user can read. The CLI reads that file and sends the token. Bitcoin Core authenticates its CLI with a cookie file in the same way.

- **Operator token.** `rpo_` followed by 43 base64url characters (32 random bytes). The daemon makes it at startup, keeps it in memory and never stores it in `ripple.db`. It compares a presented token with it in constant time.
- **The file.** `operator.token` in the data directory: the token and a newline, mode `0600`. `ripple serve` writes it after it starts listening and before it prints its startup line (ADR 0013), through a temporary file renamed over the old one. A script that waits for the startup line can therefore run operator commands at once. A daemon that fails to start writes no file. A second daemon on the same data directory fails on the store before it gets this far (ADR 0012). The daemon deletes the file as it stops accepting requests. After a crash the file holds a dead token until the next start replaces it.
- **The CLI.** An operator command finds the data directory as `ripple serve` does: `RIPPLE_DATA_DIR`, else the default (ADR 0013). It reads `operator.token` there and sends `Authorization: Bearer <operator token>` on every request to `/operator/`. The token never appears in a command argument, an environment variable or a log.
- **Refusals on `/operator/`.** The token is checked before the route, so a caller without it learns no route. Both refusals are `401` with the body `{"error":{"code":"<code>","message":"<message>"}}`:
  - no `Authorization` header, or not `Bearer`: `WWW-Authenticate: Bearer realm="ripple-operator"`, code `token_missing`, message `Ripple needs the operator token in the header Authorization: Bearer <token>.`;
  - any other value, an agent token included: `WWW-Authenticate: Bearer realm="ripple-operator", error="invalid_token"`, code `token_invalid`, message `Ripple refused this operator token.`

  An agent token never opens `/operator/`, and the operator token never opens `/mcp` (ADR 0015).
- **What the CLI says.**
  - `operator.token` does not exist: exit 3, `No Ripple daemon is running on <data dir>. Start it with ripple serve, or set RIPPLE_DATA_DIR to its data directory.`
  - It cannot be read: exit 1, with the OS error and the path.
  - Nothing answers at the port: exit 3, as ADR 0013 says.
  - `401`: exit 1, `The Ripple daemon at <url> refused the operator token from <data dir>. It runs on another data directory: set RIPPLE_DATA_DIR and RIPPLE_PORT to match it.`
- **Private files on Linux and macOS.**
  - `ripple serve` sets its umask to `077` before it creates anything, so `ripple.db`, its WAL and `operator.token` are `0600`, and directories it creates are `0700`. Measured on Bun 1.4.5 on macOS with `bun:sqlite` in WAL mode.
  - It creates a missing data directory with mode `0700`.
  - Before it opens the store, it refuses to start, with exit 1, when the data directory is not owned by the user running it or grants any permission to group or others: `The data directory <dir> is open to other users (mode 755). Run chmod 700 <dir>, then start ripple serve again.`
- **Windows** has no mode bits. The daemon sets no ACL and checks none. `%LOCALAPPDATA%\ripple` inherits the ACL of the user profile, which admits only the user, SYSTEM and Administrators. The setup docs ask an operator who passes another `--data-dir` on Windows to choose a folder under their profile.
- **Agent token hashes.** `ripple.db` keeps, for each active agent, the SHA-256 of its whole current token, unique across agents. Rotating the token replaces the hash and removing the agent clears it, so no old hash is kept. A plain SHA-256 is enough: 256 random bits cannot be guessed, and a slow hash would cost every request.
- **Files that hold an agent token** are the harnesses' MCP configurations, and Ripple never writes them. The setup docs give these rules:
  - refer to an environment variable where the harness expands one in headers (Gemini CLI does not for names that contain `TOKEN`, ADR 0002);
  - a file that holds a token in clear text has mode `0600` and stays out of version control;
  - `(umask 077; ripple agent add builder-1 > builder-1.token)` saves a new token privately;
  - a token that may have leaked is rotated with `ripple agent rotate`.

## Considered Options

- **A persistent operator token**, made once and kept across restarts: a copy would stay valid until someone rotated it by hand, and the CLI would send it to whatever listens on the port while the daemon is down (ADR 0015). With a token per start, a file is present only while a daemon runs, and a stale one is already dead.
- **No operator credential on loopback:** any OS user of the machine could register agents and read every inbox through `ripple inspect`.
- **The operator's OS identity**, from the peer credentials of a Unix socket or the ACL of a named pipe: exact, but ADR 0013 chose one HTTP listener for agents and the operator, and a loopback TCP connection gives no portable way to learn the peer's user.
- **An environment variable** such as `RIPPLE_OPERATOR_TOKEN`: harness sessions started from the operator's shell would inherit it, and every agent would hold the operator's power by default.
- **An operator agent whose token opens `/operator/`:** it breaks the rule that agent tokens never do, and it still needs a first credential to register it.
- **Setting the data directory's mode at every start** instead of refusing: it would silently change a directory the operator chose, such as `--data-dir ~`. PostgreSQL also refuses to start on a data directory that other users can read.
- **A salted or slow hash for agent tokens:** it protects passwords that people choose, not 256-bit random tokens.

## Consequences

- The operator token is a wall against other OS users, not against the operator's own processes. An agent with a shell can read `operator.token`, as it can read any harness configuration (ADR 0002). Ripple keeps agents from operator work by giving them no operator tool (ADR 0013) and by teaching none in the skill. The setup docs suggest denying the harness read access to the data directory where the harness supports it.
- Every operator command needs a daemon running on the CLI's data directory. End-to-end tests start `ripple serve` on port 0 with a temporary data directory, and pass that directory and the port to the CLI as `RIPPLE_DATA_DIR` and `RIPPLE_PORT`.
- A data directory made with a plain `mkdir` (mode `0755`) is refused until the operator runs `chmod 700` on it.
- `ripple serve` now checks the data directory in its first step and writes `operator.token` between listening and its startup line, around the steps of ADR 0013.
- A later operator on another machine needs a credential that survives restarts and travels over TLS. The CLI already sends a bearer token to a URL, so that credential arrives as a second place for the CLI to find its token, beside this file.
- Wire format and versioning uses the body `{"error":{"code","message"}}` for every refusal of the operator API, and may add fields to it.
