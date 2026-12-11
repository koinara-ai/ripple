# Versions are checked where they meet, and the agent wire only grows

One `ripple` binary is the daemon, the CLI and the source of the skill (ADRs 0007 and 0013), so all three carry the same version, the `version` of `package.json` (ADR 0011). They drift apart only during an upgrade: a new binary next to a daemon that still runs the old one, or a skill installed before the upgrade. Each pair that meets checks its versions where it meets, and only on authenticated requests (ADR 0015). The agent tools, which harnesses and skills of other releases call, change only by growing.

- **CLI and daemon: same release only.** Every request of the CLI to `/operator/` carries the header `Ripple-Version: <its version>`. After the operator token passes, and before the route runs, the daemon compares it with its own version. If they differ, or the header is missing, it refuses with `409` and the code `version_mismatch`, whose body also gives `daemon` and `client`. Nothing has run. The CLI exits 1 and says: `This ripple is <client>, but the daemon at <url> runs <daemon>. Restart the daemon with this binary: stop ripple serve, then start it again.` Every response after authentication carries `Ripple-Version: <daemon version>`, and no response before it does.
- **The operator API makes no promise across releases.** It serves only the CLI built with it, so a release may change any route or body. Scripts use the CLI.
- **Daemon and skill: the agent compares.** The daemon cannot see which skill an agent loaded. So the `agents` tool, the first call of every session (ADR 0014), returns the daemon's `version`. The skill states its own version twice: as `metadata.version` in its frontmatter (ADR 0007), and in its body as `This skill is for Ripple <version>.`, on a line that release-please rewrites through the `x-release-please-version` marker, because a harness may not show the model the frontmatter. When the two differ, the skill tells the agent to tell its operator once, `Ripple is <daemon> but my ripple skill is <skill>: please run ripple skill install`, then to keep working and follow each tool's own description and schema where they disagree with the skill.
- **Where else the version shows.** The MCP server info is `{ "name": "ripple", "version": "<version>" }`. The 2026-07-28 era sends it with every result, the 2025 era in the answer to `initialize`. The first line of the server instructions names the version too. `ripple --version` prints it, and `ripple serve` prints it in its startup line (ADR 0013).
- **How the agent tools change.** Agents and skills of another release call them until their operator reinstalls, so between releases:
  - a result may gain fields, and a field may gain values (a kind, a state, a cause). Clients and the skill ignore fields they do not know, and output schemas never close an object or list a string's values (ADR 0017);
  - a tool may gain optional arguments and new refusal codes. A code keeps its meaning forever and is never reused;
  - an argument the daemon does not know is refused with `invalid_argument`, naming it, so a skill newer than its daemon fails loudly instead of losing what it asked for;
  - an agent that meets a code it does not know acts on the message, and tells its operator if that is not enough. It handles a message of a kind it does not know like a note, and reports that its skill is stale;
  - removing or renaming a tool, an argument, a field, a kind or a code, changing a type, making an argument required, or changing what a value means, is a breaking change: a `!` commit, so a minor release before 1.0 (ADR 0011), with the skill changed in the same release.
- **Stored formats never change.** Message ids, agent names and idempotency keys already stored keep their form forever (ADRs 0001 and 0018). The store itself moves forward through migrations, and a binary older than its store refuses to start (ADR 0012).

## Considered Options

- **A compatibility range between CLI and daemon**, such as the same minor version: the operator API would need compatibility code across patch releases, for a mismatch that the documented upgrade, which restarts the daemon (ADR 0013), already ends.
- **The CLI checks a version route before each command:** one more request per command, and a public version route is what ADR 0015 rules out. A header checked by the daemon refuses before anything runs.
- **A warning instead of a refusal:** an old daemon could misread a request from a newer CLI, such as an `agent remove` whose body changed, and act on it.
- **The daemon refuses agents whose skill is stale:** it cannot see the skill. An argument that carries the skill's version would cost every call a field the model must copy right.
- **The version only in the server instructions:** harnesses show instructions unevenly (ADR 0007), while every session calls `agents` first.
- **Ignoring unknown arguments**, as a lenient server would: a mistyped `idempotency_key` would silently store a second message on a retry.
- **Versioned tool names or routes** (`send2`, `/operator/v2/`): before 1.0 a breaking change raises the minor version and ships with its skill, so parallel versions would be dead weight.

## Consequences

- After an upgrade the operator must restart the daemon before any `ripple agent` or `ripple inspect` command works, which the upgrade steps already require.
- Agents notice a stale skill only when a session calls `agents`. A session that started before the upgrade keeps its old skill until it restarts.
- A test fails when the version line in the skill's body differs from `package.json`, like the test that already checks `metadata.version` (ADR 0007).
- End-to-end tests run the CLI and the daemon from the same build, so they match. One test sends another `Ripple-Version` and expects `version_mismatch`.
