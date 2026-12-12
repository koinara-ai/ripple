# Real run: the Ripple plugin in Claude Code and OMP

Run on 2026-12-12. Outcome: **passed**, in both harnesses: a fresh install from a git source, two sessions as two agents, a session with no token, and an update across a release.

The plugin is the one this branch adds: `skills/ripple/` as the plugin root (`SKILL.md`, `.claude-plugin/plugin.json`, `.mcp.json`), listed by `.claude-plugin/marketplace.json` with a `git-subdir` source on this repository at path `skills/ripple`. Every token and path below is a placeholder.

## Versions

- ripple: 0.6.1, built from this branch with `bun run build`
- Claude Code: 2.1.346
- OMP: 19.4.11, the isolated install with its own `HOME`
- macOS, 2026-12-12

## Standing in for the release branch

The catalog installs from the branch `release`, which only the release workflow moves, and only to a published tag. That branch did not exist yet, so the run used two throwaway branches of this repository on GitHub, deleted afterwards:

- `probe/gh-141-plugin` stood in for `main`: this branch's head, plus commits that changed only the catalog's `ref`, last to `probe/gh-141-release` (a first install, with the catalog pointing at `probe/gh-141-plugin` itself, was uninstalled before the runs below);
- `probe/gh-141-release` stood in for `release`, at this branch's head (plugin version 0.6.1).

To stand in for a release, a commit on `probe/gh-141-plugin` set the plugin's version to 0.6.2, as release-please does. Then `probe/gh-141-release` moved to it, as the release workflow does.

## Setup

```sh
mkdir -m 700 <scratch>/data
dist/ripple serve --port <port> --data-dir <scratch>/data
(umask 077; RIPPLE_DATA_DIR=<scratch>/data RIPPLE_PORT=<port> dist/ripple agent add alpha > <scratch>/alpha.token)
(umask 077; RIPPLE_DATA_DIR=<scratch>/data RIPPLE_PORT=<port> dist/ripple agent add beta > <scratch>/beta.token)
```

Each session started from a minimal environment: `env -i` with `PATH`, `HOME`, `LANG`, `USER`, `LOGNAME`, `SHELL`, `TERM` and `TMPDIR`, plus `RIPPLE_PORT=<port>`, plus `RIPPLE_TOKEN` when the row says so.

## `claude plugin validate`

On the marketplace root:

```text
Validating marketplace manifest: <repository>/.claude-plugin/marketplace.json

✔ Validation passed
```

On `skills/ripple/`:

```text
  ❯ mcpServers: ripple http http://127.0.0.1:${RIPPLE_PORT:-7475}/mcp
  ❯ skills: ripple:ripple
✔ Validation passed
```

It also printed the checks of Anthropic's plugin directory, which "do not change the result": no icon, and no `privacyPolicyUrl` for a plugin that connects to an MCP server.

## Claude Code

**Isolation.** Claude Code needs its operator's sign-in, so it ran with the operator's configuration folder, but with `CLAUDE_CODE_PLUGIN_CACHE_DIR=<scratch>/plugins`. That folder holds the marketplaces, the installed plugins and their cache, and started empty: `claude plugin marketplace list` showed none of the operator's marketplaces. The marketplace and the plugin were declared at project scope in a scratch project folder, and every session ran with `--setting-sources project,local`.

**Install, from the private repository on GitHub** (the operator's git credentials are stored by `gh auth setup-git`):

```text
$ claude plugin marketplace add 'ivanzamarro/ripple#probe/gh-141-plugin' --scope project
✔ Successfully added marketplace: ripple (declared in project settings)
$ claude plugin install ripple@ripple --scope project
✔ Successfully installed plugin: ripple@ripple (scope: project)
```

`installed_plugins.json` recorded version `0.6.1` and the commit of `probe/gh-141-release`. The cache, `cache/ripple/ripple/0.6.1/`, held only `SKILL.md`, `.claude-plugin/` and `.mcp.json`: the skill folder, not the repository.

**Sessions.** Three sessions started together, each with:

```sh
claude -p "Call the agents tool of the ripple MCP server once, then reply with only the value of its field you." \
  --setting-sources project,local --allowedTools 'mcp__plugin_ripple_ripple__agents' \
  --output-format stream-json --verbose --no-session-persistence
```

| | `RIPPLE_TOKEN` of alpha | `RIPPLE_TOKEN` of beta | no `RIPPLE_TOKEN` |
| --- | --- | --- | --- |
| `init` `mcp_servers` | `plugin:ripple:ripple`, `connected` | `plugin:ripple:ripple`, `connected` | `plugin:ripple:ripple`, `failed` |
| `init` `tools` of the server | `mcp__plugin_ripple_ripple__` + `acknowledge`, `agents`, `conversations`, `inbox`, `questions`, `read`, `reply`, `search`, `send`, `wait`, `withdraw` | the same | none |
| `init` `skills` | `ripple:ripple` | `ripple:ripple` | `ripple:ripple` |
| Calls | `Skill`, `ToolSearch`, `mcp__plugin_ripple_ripple__agents` | the same | none of the server's |
| Result | `alpha` | `beta` | the agent said the ripple server failed to connect because it refused the token, and showed no sign-in |
| Daemon log | nothing refused | nothing refused | `ripple: refused 401 /mcp token_invalid` |

**One `--allowedTools` entry for every tool.** A further session, with the plugin loaded by `--plugin-dir skills/ripple` and `--allowedTools mcp__plugin_ripple_ripple`, asked to call `agents` and then `inbox`, called both, with no permission denial in its `result` event.

**The session's inbox socket.** With the plugin's `Ripple-Claude-Code-Socket: ${CLAUDE_CODE_MESSAGING_SOCKET:-}` header, a session loaded by `--plugin-dir skills/ripple` with `RIPPLE_PORT` pointing at a local listener that recorded only the header's shape sent a 24-character path ending in `.sock`, with no such variable in its starting environment: Claude Code sets it before it connects MCP servers, so Claude Code waking gets the socket from the plugin.

**Update across a release.**

```text
$ claude plugin update ripple@ripple --scope project              # nothing moved
✔ ripple is already at the latest version (0.6.1).
# probe/gh-141-plugin gets the 0.6.2 commit; probe/gh-141-release stays
$ claude plugin marketplace update ripple
✔ Successfully updated marketplace: ripple
$ claude plugin update ripple@ripple --scope project
✔ ripple is already at the latest version (0.6.1).
# probe/gh-141-release moves to the 0.6.2 commit
$ claude plugin update ripple@ripple --scope project
✔ Plugin "ripple" updated from 0.6.1 to 0.6.2 for scope project (<scratch>/project). Restart to apply changes.
```

`installed_plugins.json` then recorded `0.6.2` and the commit `probe/gh-141-release` had moved to.

## OMP

**Isolation.** The isolated install with its own `HOME`, which holds no other marketplace or plugin.

**A git source with a ref.** OMP clones a marketplace's default branch: its `marketplace add` takes no ref (`classifySource` and `cloneAndReadCatalog` in its `fetcher.ts`). The catalog is not on `main` before this branch merges, so the marketplace was added from a local clone of `probe/gh-141-plugin`. The plugin itself came through the catalog's `git-subdir` source, from `probe/gh-141-release`.

The isolated `HOME` cannot reach the operator's macOS keychain, so git's credential helper (`gh auth git-credential`) failed with `Authentication failed`, as it will for any user without stored, non-interactive credentials. So git served the repository's URL from a local mirror of GitHub, with `GIT_CONFIG_GLOBAL` naming a file that holds only `[url "file://<scratch>/mirror.git"] insteadOf = https://github.com/ivanzamarro/ripple.git`. The mirror was fetched from GitHub after each move of `probe/gh-141-release`. Claude Code's run above is the install from the private repository.

```text
$ omp plugin marketplace add <scratch>/probe-clone
✓ Added marketplace: <scratch>/probe-clone
$ omp plugin install ripple@ripple --scope project
✓ Installed ripple from ripple (0.6.1)
```

The cache, `.omp/plugins/cache/plugins/ripple___ripple___0.6.1/`, held only `SKILL.md`, `.claude-plugin/` and `.mcp.json`.

**`omp render-system`**, which prints the system prompt a new session would send:

| | `RIPPLE_TOKEN` set | no `RIPPLE_TOKEN` |
| --- | --- | --- |
| Tools | `mcp__ripple_ripple_` + `acknowledge`, `agents`, `conversations`, `inbox`, `questions`, `read`, `reply`, `search`, `send`, `wait`, `withdraw` | none of the server's |
| Server section | `### ripple:ripple` | absent |
| Skills | `- ripple: Ripple is a shared inbox …`, from the plugin root | the same |

**Two agents at once.** Two `omp -p --no-session "Call the agents tool of the ripple MCP server once, then reply with only the value of its field you."` started together, with the tokens of alpha and beta, printed `alpha` and `beta`.

**A user copy of the skill too.** With a copy of `SKILL.md` at `~/.agents/skills/ripple/SKILL.md` (its description marked `USERCOPY`), `omp render-system` listed both:

```text
- agents/ripple: USERCOPY Ripple is a shared inbox …
- ripple: Ripple is a shared inbox …
```

OMP loads both, the user copy under `agents/ripple`. The copy was removed afterwards.

**Update across a release.**

```text
$ omp plugin upgrade                                    # nothing moved
All marketplace plugins are up to date.
$ omp plugin upgrade ripple@ripple --scope project
Upgraded ripple@ripple (project) to 0.6.1
# probe/gh-141-release moves to the 0.6.2 commit
$ omp plugin upgrade
All marketplace plugins are up to date.
$ omp plugin upgrade ripple@ripple --scope project
Upgraded ripple@ripple (project) to 0.6.2
```

With no name, OMP checks only catalog entries that declare a `version`, and Ripple's declares none, so it reported nothing to update even after the release. The named upgrade always reinstalls from the ref.

## Clean-up

Both plugins uninstalled and both marketplaces removed, the daemon stopped, both probe branches deleted from GitHub, and the scratch data, tokens, mirror, clones and outputs deleted. No raw output was kept.
