# A ripple.toml declares the setup, and ripple apply converges to it

Setting up Ripple is imperative today. The operator starts the daemon with flags or environment variables, registers each agent with `ripple agent add`, writes each harness's MCP configuration and token by hand (ADR 0016 left those files to the operator), and installs the skill. A team that runs a coordinator and several builders across Claude Code and OpenCode needs to declare that setup once, review changes to it in version control, and reproduce it on another machine. So the operator declares it in a `ripple.toml`, and `ripple apply` brings the daemon and the files in line with it. `apply` is an operator client of `/operator/`, like every other operator command (ADR 0013): neither the wire nor the daemon changes.

- **The file.** TOML 1.0, `ripple.toml` by default, with these keys and no others:

  | Key | Required | Value |
  | --- | --- | --- |
  | `version` | yes | `1` |
  | `[daemon]` `port` | no | 1 to 65535 |
  | `[daemon]` `data_dir` | no | a path |
  | `[daemon]` `wake` | no | `"herdr"` (ADR 0022) |
  | `[[agent]]` `name` | yes, in each agent | an agent name (ADR 0001) |
  | `[[agent]]` `harness` | yes, in each agent | `"claude-code"`, `"opencode"` or `"omp"` |
  | `[[agent]]` `mcp_config` | yes, in each agent | the path of the MCP configuration file that `apply` writes for the agent |
  | `[skill]` `install` | yes, in the table | `"user"`, for the two user folders of `ripple skill install`, or skill folders, as its `--dir` (ADR 0007) |

  A relative path is relative to the folder that holds `ripple.toml`, and a leading `~/` is the user's home, so the file means the same from any working directory. Names are unique in the file, and so are `mcp_config` files: one file holds one `ripple` server.
- **No secret in the file.** No key holds a token, so the file can live in version control. Tokens go only into the harness configurations that `apply` writes.
- **The schema.** A JSON Schema (draft 2020-12) describes the file. The binary embeds it, and the docs site publishes it at `https://ivanzamarro.github.io/ripple/schemas/ripple.schema.json`, so an editor with a TOML language server such as Taplo completes and checks the file. It refuses unknown keys.
- **`ripple config check [--config <path>]`.** Checks the file against the embedded schema and the uniqueness rules, without a daemon. It reports every error, TOML syntax included, one per line on stderr as `<path>:<line>: <message>`, and exits 1. A valid file prints `<path> is valid.` and exits 0. `apply` and `serve --config` check the file the same way before they do anything.
- **`ripple serve --config <path>`.** Takes `port`, `data_dir` and `wake` from `[daemon]`. A flag, then an environment variable, still wins over the file. Without `--config`, `serve` reads no file, so a daemon that a service manager starts does not depend on its working directory.
- **`ripple apply [--config <path>] [--dry-run] [--prune] [--rotate <name>]...`.** It reaches the daemon at `RIPPLE_PORT` and `RIPPLE_DATA_DIR`, else at the file's `[daemon]` values, else at the defaults of ADR 0013. It reads the daemon's agents (`GET /operator/agents`), every declared configuration file and every skill folder, then makes a plan:
  - an agent the daemon does not know is registered (`POST /operator/agents`), and its configuration is written at once with the new token;
  - `--rotate <name>` gets an active agent a new token (`POST /operator/agents/{name}/rotate`) and writes it. `apply` replaces a token only then;
  - otherwise, an active agent's configuration is rewritten when it differs from what `apply` would write, or is open to other users, with the token it already holds;
  - each skill folder whose `ripple/SKILL.md` differs from the embedded skill gets it, written as `ripple skill install` writes it;
  - drift: an active agent on the daemon that the file does not declare. It is reported, and removed (`POST /operator/agents/{name}/remove`) only with `--prune`. Removed agents are history, not drift.

  Each declared agent gets at most one of those first three steps, and the agents' steps come in the file's order; the skill installs follow, in the order of `install`, and the removals come last. `--dry-run` prints the plan and changes nothing. A plan with no step prints `Nothing to change.`, so a second `apply` changes nothing.
- **Refusals before any change.** `apply` refuses the whole plan, lists every reason and exits 1 when:
  - a declared agent was removed: its name is never reissued (ADR 0001), so the file must declare another;
  - a declared active agent's configuration holds no token, and the run has no `--rotate` for it: Ripple keeps only a hash of a token (ADR 0002) and cannot write it again;
  - `--rotate` names an agent that the file does not declare;
  - a configuration file exists but is not valid JSON, is not a JSON object, or holds something other than an object where the `ripple` entry goes: `apply` never overwrites what it cannot read;
  - a step would write a configuration whose folder, or nearest existing folder, its user may not write: the write would fail after the daemon issued a token, losing it;
  - two declared agents lead to one real file, through a symbolic link: they would overwrite each other's token. Paths are compared by the real path of their nearest existing folder, joined with the rest, so a file that does not exist yet is compared too, and, as declared paths are, ignoring case and Unicode composition on every system.

  A step that fails stops the run, after the lines of the steps already done. Running `apply` again converges from there. A new agent's configuration is written right after its registration, so a failure loses at most one token. When the request or the write of a `register` or `rotate` fails, the daemon may have issued a token that never reached the file, and after a rotation the old one may be revoked too: `apply` says so and asks to run it again with the same options and `--rotate <name>`, leaving out `--rotate` for each agent registered or rotated above, since it cannot tell a refusal from an answer lost after a commit. (Amended: this held only for a failed write, and a failed request asked for `ripple apply` again, whose plan then saw a revoked token as current; the advice was `ripple apply --rotate <name>` alone, which dropped the run's other options.) A rewrite reads its file again before it writes, and stops with the same advice if the token is gone. SIGINT and SIGTERM let the step under way finish, so a token the daemon issued still reaches its file, then stop the run before the next step, with exit 130 or 143; a signal during the last step lets the run finish, and a second signal changes nothing. SIGHUP is ignored for the whole run, so `nohup` keeps its meaning and a closed terminal lets the run finish. As a consequence, a daemon that accepts a request and never answers holds `apply` until the request times out, after 10 seconds, and the run stops as when the daemon went away; a configuration file that never opens holds it until SIGKILL. (Amended: the request used to give up only after about six minutes, Bun's own fetch limit.) (Amended: a signal used to end `apply` wherever it was, between a rotation and its write included.)
- **The harness configurations it writes.** `apply` changes only the `ripple` entry and keeps every other key and server in the file. It writes a temporary file and renames it over the target, at mode `0600`, and creates missing folders with mode `0700`. The temporary file sits beside the target, has a random name that starts with the target's, and is created only if no file is there, so a file or link that another local user plants never receives the token. A configuration that is a symbolic link keeps it: `apply` writes the file the link leads to, which is the file made private. The entry holds the URL `http://127.0.0.1:<port>/mcp` and the header `Authorization: Bearer <token>`, plus, with `wake = "herdr"`, the two Herdr headers of ADR 0022 in the harness's own syntax for environment variables. These files hold tokens in clear text, and the docs list them for `.gitignore`. `apply` never prints a token. This amends ADR 0016, which left these files to the operator.
- **Harness formats and their versions.** Each `harness` value names one configuration format, verified with a named release of the harness:

  | `harness` | File | Entry | Verified with |
  | --- | --- | --- | --- |
  | `claude-code` | the file given to `claude --mcp-config`, or a project's `.mcp.json` | `mcpServers.ripple`: `type: "http"`, `url`, `headers` | Claude Code 2.1.345 |
  | `opencode` | a project's `opencode.json` | `mcp.servers.ripple`: `type: "remote"`, `url`, `headers` | OpenCode 2.4.1 |
  | `omp` | a project's `.omp/mcp.json` | `mcpServers.ripple`: `type: "http"`, `url`, `headers`, with the Herdr headers as `${VAR:-}` | OMP 19.4.11 |

  A value's format never changes. When a harness changes its format in a way its older releases cannot read, Ripple adds a new value for the new format, named after the harness release that brought it (`opencode-3`, say), and the old value keeps writing the old format. Upgrading Ripple then never rewrites a configuration into a format that the installed harness cannot read: moving to the new format is the operator's edit, reviewed like any other. A change that every supported release reads is made under the same value.
- **How the file grows.** As the agent wire does (ADR 0019). A later release may add optional keys and values. A binary refuses keys and values it does not know, naming them, so a typo or a file written for a newer Ripple fails loudly. Removing or renaming a key, or changing what a value means, is a breaking change that raises `version`. The schema on the site follows `main`, so an editor may offer a key that an older binary refuses: `ripple config check`, run with the installed binary, decides.

## Considered Options

- **Bun's built-in TOML parser** (`Bun.TOML.parse`, and `import` of a `.toml` file). Measured on Bun 1.4.5: its `SyntaxError` carries no position in the TOML text (its `line` and `column` are those of the JavaScript that called it), and it returns plain values. Neither a syntax error nor a schema error could name its line.
- **smol-toml 1.9.1** (BSD-3-Clause, no dependencies): exact lines for syntax errors, but plain values with no positions, so schema errors would need a second, hand-written TOML scanner to find each key's line. **toml-eslint-parser 1.0.3** (MIT, with eslint-visitor-keys 5 under Apache-2.0) returns a syntax tree in which every table, key and array element has its line, so one parser gives the values and the line of every error. Chosen. Its syntax errors sometimes point one line late, at the token where it noticed the problem.
- **A JSON Schema library such as Ajv:** five packages for the dozen keywords the schema uses. A small interpreter of those keywords validates against the schema itself and words each error for a TOML reader. A test fails when the schema uses a keyword the interpreter does not know, so the published schema stays the one source.
- **YAML or JSON:** YAML's implicit typing turns `no` into false and `0700` into a number, and JSON has no comments. TOML is what Cargo and uv use, and the request named it.
- **A key per harness**, such as `project` for OpenCode, as the request sketched: OpenCode would then accept only a project's `opencode.json`. One `mcp_config` path for every harness says the same thing, covers per-launch files, and keeps the schema free of conditions that editors and error messages handle poorly.
- **Rotating implicitly** when a declared agent's configuration has lost its token: it would silently cut off any session that still holds the old token elsewhere. Rotation is always asked for.
- **Removing undeclared agents by default**, as a strict converger would: an agent registered by hand for an experiment would lose its token on the next `apply`. Drift is reported, and `--prune` removes it.
- **Checking each token through `/mcp`** to find one rotated by hand: `apply` would act as the agent, on the agents' surface. A token rotated outside `apply` is fixed with `--rotate`.
- **A reference to an environment variable instead of the token**, where the harness expands one: the token would have to be printed or stored somewhere else for the operator's shell. A later optional key can add it.
- **`ripple serve` reading `./ripple.toml` without `--config`:** a daemon started from another folder, or by a service manager, would silently change its port or data directory.

## Consequences

- With `[daemon]` values in the file, `ripple agent ...` and `ripple inspect ...` still reach the daemon through `RIPPLE_PORT` and `RIPPLE_DATA_DIR`, which must match.
- The generated files hold tokens. They must stay out of version control, which the docs say and `apply` cannot enforce.
- A new module, `configuration`, holds the file, the plan and its adapters. Its use cases run in the CLI process, against the operator API and the file system, not in the daemon. This departs from ADR 0013, where the daemon runs the use case and the CLI prints its result: the harness configurations and skill copies are the operator's files, on the operator's machine, and the daemon needs no new route, so `apply` composes the operator API's existing ones. In a real apply, the use case reports a refused plan, each finished step and a stopped run through an output port, `ApplyProgress`, which the CLI words, instead of refusing with a `DomainError`: a plan refuses for several reasons at once, and none of them crosses the wire. In a dry run, the use case returns the plan with its problems, and the CLI refuses a dry run that has any, the way a handler translates a `DomainError`.
- A new harness format needs a real run before it ships, as the first ones did.
- `scripts/real-run.ts` sets up its runs with a `ripple.toml` and `ripple apply`, for each coordinator harness it runs.
- The repository's own GitHub settings, the other half of the request, are code too: `.github/repository.yml` declares them, `bun run settings:check` validates it inside `bun run validate`, and a repository admin compares and applies it with `bun run settings:diff` and `bun run settings:sync`, since a workflow's token cannot reach these settings.
