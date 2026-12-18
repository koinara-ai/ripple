---
title: Configure Ripple as code
description: Declare the daemon, its agents and the skill in one ripple.toml kept in version control, and let ripple apply register the agents and write each harness configuration.
sidebar:
  order: 3
---

The end result: one `ripple.toml`, a [configuration file](/ripple/learn/configuration-as-code/#configuration-file), in version control that declares a coordinator in Claude Code and a builder in OpenCode, and one command, [`ripple apply`](/ripple/reference/cli/#ripple-apply), that registers both agents, writes each one's [harness configuration](/ripple/learn/configuration-as-code/#harness-configuration) with its own token, and installs the skill. [Applying](/ripple/learn/configuration-as-code/#apply) again changes nothing, so the same file sets up another machine the same way.

It assumes you know [agents and addresses](/ripple/learn/agents-and-addresses/). Every key is in the [configuration file reference](/ripple/reference/configuration-file/).

## 1. Declare the setup

Write `ripple.toml` in the folder you keep under version control, such as your team's repository:

```toml
#:schema https://koinara-ai.github.io/ripple/schemas/ripple.schema.json
version = 1

[[agent]]
name = "coordinator"
harness = "claude-code"
mcp_config = ".ripple/coordinator.mcp.json"

[[agent]]
name = "builder-1"
harness = "opencode"
mcp_config = "../app/opencode.json"

[skill]
install = ["user"]
```

Each [`mcp_config`](/ripple/reference/configuration-file/#mcp_config) is the file that [`ripple apply`](/ripple/reference/cli/#ripple-apply) writes for that agent, relative to `ripple.toml`. The coordinator gets a file to pass to `claude --mcp-config`. The builder gets the `opencode.json` of the project it works in. With the first line, an editor with a TOML language server completes and checks the file as you type.

## 2. Check it

```sh
ripple config check
```

It needs no daemon. It prints `ripple.toml is valid.`, or each error with its line. The harness list names `plugin`. With `harness = "codex"` for the builder, it prints:

```text
ripple.toml:11: agent[1].harness must be "claude-code", "opencode", "omp" or "plugin".
```

It reports every schema error at once; a TOML syntax error is reported alone, as the [`ripple config check`](/ripple/reference/cli/#ripple-config-check) reference describes.

## 3. Keep the tokens out of version control

The files that [`ripple apply`](/ripple/reference/cli/#ripple-apply) writes hold each agent's token in clear text, at mode `600` on Linux and macOS. `ripple.toml` holds none. Ignore the generated files in each repository that contains one:

```sh
echo '.ripple/' >> .gitignore
echo 'opencode.json*' >> ../app/.gitignore
```

The `*` also covers a temporary file that holds the token, such as `opencode.json.<random>.tmp`, which an apply stopped halfway can leave beside its configuration. Ignoring `opencode.json` also takes that project's other OpenCode settings out of version control. [`ripple apply`](/ripple/reference/cli/#ripple-apply) says how it writes each configuration.

## 4. See the plan

Start the daemon in its own terminal:

```sh
ripple serve
```

Then ask for the [plan](/ripple/learn/configuration-as-code/#plan). A dry run reads the daemon's agents and the files, and changes nothing:

```sh
ripple apply --dry-run
```

```text
register coordinator and write its configuration to /home/ada/team/.ripple/coordinator.mcp.json
register builder-1 and write its configuration to /home/ada/app/opencode.json
install the ripple skill <version> at /home/ada/.agents/skills/ripple/SKILL.md
install the ripple skill <version> at /home/ada/.claude/skills/ripple/SKILL.md
```

`<version>` is the version of your `ripple` binary, whose skill it installs.

## 5. Apply it

```sh
ripple apply
```

```text
Registered coordinator and wrote its configuration to /home/ada/team/.ripple/coordinator.mcp.json.
Registered builder-1 and wrote its configuration to /home/ada/app/opencode.json.
Installed the ripple skill <version> at /home/ada/.agents/skills/ripple/SKILL.md.
Installed the ripple skill <version> at /home/ada/.claude/skills/ripple/SKILL.md.
```

Start each session with its configuration:

```sh
claude --mcp-config .ripple/coordinator.mcp.json   # in the team folder
opencode                                           # in ../app
```

Run [`ripple apply`](/ripple/reference/cli/#ripple-apply) again at any time. When the daemon and the files already match the file, it prints `Nothing to change.` and writes nothing.

## 6. Change the setup

Edit `ripple.toml`, run [`ripple apply --dry-run`](/ripple/reference/cli/#--dry-run) to see what will change, then [`ripple apply`](/ripple/reference/cli/#ripple-apply):

- **Add an agent.** Add an [`[[agent]]`](/ripple/reference/configuration-file/#agent) table. [`ripple apply`](/ripple/reference/cli/#ripple-apply) registers it and writes its configuration.
- **Replace a token** that may have leaked: [`ripple apply --rotate builder-1`](/ripple/reference/cli/#--rotate). The old token stops working at once, and the new one goes into the agent's configuration. Restart that agent's session. [`ripple apply`](/ripple/reference/cli/#ripple-apply) replaces a token only when [`--rotate`](/ripple/reference/cli/#--rotate) names its agent.
- **Remove an agent.** Delete its table. [`ripple apply`](/ripple/reference/cli/#ripple-apply) then reports it as [drift](/ripple/learn/configuration-as-code/#drift), `builder-1 is active on the daemon but not declared in ripple.toml: ripple apply --prune removes it.`, and [`ripple apply --prune`](/ripple/reference/cli/#--prune) removes it. Its name is never reissued, so declare a new agent under another name.
- **Move the daemon to another port.** Set it in [`[daemon]`](/ripple/reference/configuration-file/#daemon), restart the daemon with [`ripple serve --config ripple.toml`](/ripple/reference/cli/#ripple-serve), and run [`ripple apply`](/ripple/reference/cli/#ripple-apply), which writes the new URL into every configuration and keeps each token. Then restart each agent's session, and set [`RIPPLE_PORT`](/ripple/reference/cli/#ripple_port) to the new port for the other `ripple` commands. `ripple agent` and `ripple inspect` can take [`--config ripple.toml`](/ripple/reference/cli/#--config) instead.
- **Wake idle agents in Herdr.** Set [`wake = "herdr"`](/ripple/reference/configuration-file/#wake) in [`[daemon]`](/ripple/reference/configuration-file/#daemon), restart the daemon with [`ripple serve --config ripple.toml`](/ripple/reference/cli/#ripple-serve), and run [`ripple apply`](/ripple/reference/cli/#ripple-apply), which adds the Herdr headers to every configuration. Then restart each agent's session. [`ripple apply`](/ripple/reference/cli/#ripple-apply) [takes waking only from the file](/ripple/reference/configuration-file/#wake).
- **Wake idle agents in Claude Code.** Set [`wake = "claude-code"`](/ripple/reference/configuration-file/#wake) instead, restart the daemon the same way, and run [`ripple apply`](/ripple/reference/cli/#ripple-apply), which adds the inbox socket's `headersHelper` to every Claude Code configuration. OpenCode and OMP configurations get nothing extra. Then restart each Claude Code session. To wake through Herdr and Claude Code both, set `wake = ["herdr", "claude-code"]`: [`ripple apply`](/ripple/reference/configuration-file/#wake) then writes both sets of additions into each Claude Code configuration.
- **Wake idle agents in OpenCode.** Set [`wake = "opencode"`](/ripple/reference/configuration-file/#wake) in [`[daemon]`](/ripple/reference/configuration-file/#daemon), and restart the daemon with [`ripple serve --config ripple.toml`](/ripple/reference/cli/#ripple-serve). [`ripple apply`](/ripple/reference/cli/#ripple-apply) is not needed for it: it adds nothing to any configuration. Run each OpenCode session on the shared service, as [Connect a harness](/ripple/guides/connect-a-harness/#opencode) says: see [Wake agents in OpenCode](/ripple/guides/wake-agents-in-opencode/).
- **Wake through a path inside the session.** Set [`wake = "in-session"`](/ripple/reference/configuration-file/#wake) in [`[daemon]`](/ripple/reference/configuration-file/#daemon), and restart the daemon with [`ripple serve --config ripple.toml`](/ripple/reference/cli/#ripple-serve). [`ripple apply`](/ripple/reference/cli/#ripple-apply) adds nothing to any configuration for it. The path calls the [`news` tool](/ripple/reference/tools/#news): see [News request](/ripple/learn/waiting-and-waking/#news-request). Its clients: [the OMP extension](/ripple/guides/wake-agents-in-omp/), and, as open work, a Claude Code hook (#301).
- **Hold or refuse messages with a hook.** Add a [`[[hook]]`](/ripple/reference/configuration-file/#hook) table to `ripple.toml` with [`decide`](/ripple/reference/configuration-file/#decide), so Ripple holds or refuses the messages it matches. A table with [`run`](/ripple/reference/configuration-file/#run) instead has a program of yours decide, and an audit hook records changes without deciding anything. [Check messages with hooks](/ripple/guides/check-messages-with-hooks/) sets up one of each kind. Check the file with [`ripple config check`](/ripple/reference/cli/#ripple-config-check). Restart the daemon with [`ripple serve --config ripple.toml`](/ripple/reference/cli/#ripple-serve), since it reads its hooks only when it starts, then run [`ripple hook list`](/ripple/reference/cli/#ripple-hook-list) to see the hooks it runs. [`ripple apply`](/ripple/reference/cli/#ripple-apply) does not run hooks, and it refuses a file whose hooks break a rule.

## When apply refuses

[`ripple apply`](/ripple/reference/cli/#ripple-apply) checks the whole plan before it changes anything. When something stands in the way, it prints every reason and `ripple apply changed nothing.`, and exits `1`. `<path>` is the agent's harness configuration, as [`ripple apply`](/ripple/reference/cli/#ripple-apply) resolved it:

| It says | Why | Fix |
| --- | --- | --- |
| [`builder-1 was removed, and a name is never reissued`](/ripple/reference/cli/#ripple-apply) | The file declares an agent that was removed | Declare another name |
| [`builder-1 is registered, but <path> holds no token for it`](/ripple/reference/cli/#ripple-apply) | The agent's configuration was deleted or edited, and Ripple keeps only a hash of each token | [`ripple apply --rotate builder-1`](/ripple/reference/cli/#--rotate) |
| [`--rotate builder-9 names no agent that ripple.toml declares`](/ripple/reference/cli/#ripple-apply) | A typo in [`--rotate`](/ripple/reference/cli/#--rotate) | Name a declared agent |
| [`ripple apply cannot use <path> for builder-1: it is not valid JSON`](/ripple/reference/cli/#ripple-apply) | The configuration has comments, a trailing comma or nothing in it, and [`ripple apply`](/ripple/reference/cli/#ripple-apply) never overwrites what it cannot read | Fix the file, or move it away |
| [`ripple apply cannot use <path> for builder-1: it is not a JSON object`](/ripple/reference/cli/#ripple-apply) | The configuration is JSON, but a list or a single value | Fix the file, or move it away |
| [`ripple apply cannot use <path> for builder-1: its mcpServers is not a JSON object`](/ripple/reference/cli/#ripple-apply) (for OpenCode, `its mcp` or `its mcp.servers`) | The key that holds the MCP servers holds something else | Fix the file, or move it away |
| [`ripple apply cannot use <path> for builder-1: it leads to a folder`](/ripple/reference/cli/#ripple-apply) | The path, or the target of a link on it, ends in `/`, `.` or `..` | Declare the path of a file |
| [`ripple apply cannot use <path> for builder-1: it leads through a symbolic link to nothing`](/ripple/reference/cli/#ripple-apply) | A folder on the path is a link whose target does not exist | Fix the link, or declare another path |
| [`ripple apply cannot use <path> for builder-1: it leads through . or .. under a folder that does not exist`](/ripple/reference/cli/#ripple-apply) | A link's target climbs out of a folder that is not there | Fix the link, or declare another path |
| [`ripple apply cannot use <path> for builder-1: EACCES: ...`](/ripple/reference/cli/#ripple-apply), `EISDIR: ...` or `ELOOP: ...` | The system cannot read the file, the path names a folder, or its links loop | Fix the permissions, the path or the links |
| [`ripple apply cannot use <path> for builder-1: it leads through too many symbolic links`](/ripple/reference/cli/#ripple-apply) | The links on the path changed while [`ripple apply`](/ripple/reference/cli/#ripple-apply) followed them | Fix the links |
| [`ripple apply cannot write <path> for builder-1: its user may not write the folder it goes in`](/ripple/reference/cli/#ripple-apply) | The folder of the configuration, or the nearest one that exists, is read-only | Fix the folder's permissions, or declare another path |
| [`builder-1 and coordinator would share one harness configuration`](/ripple/reference/cli/#ripple-apply) | Two paths lead to one file, through a symbolic link | Declare another [`mcp_config`](/ripple/reference/configuration-file/#mcp_config) for one of them |

If a step fails halfway, [`ripple apply`](/ripple/reference/cli/#ripple-apply) stops, lists the steps it did, and names the one that failed. Fix the cause and run it again. When a registration or a rotation may have lost the agent's token, [`ripple apply`](/ripple/reference/cli/#ripple-apply) says so and asks for [`ripple apply --rotate <name>`](/ripple/reference/cli/#--rotate), where `<name>` is the agent of that step, which gives it a new token: see [a lost token in ripple apply](/ripple/reference/cli/#ripple-apply). A configuration that is a symbolic link keeps its link: [`ripple apply`](/ripple/reference/cli/#ripple-apply) writes the file it leads to, and makes that file private.

To stop a run, press Ctrl+C, or on Linux and macOS send it SIGTERM. [`ripple apply`](/ripple/reference/cli/#ripple-apply) finishes the step under way, then stops before the next one and says how to finish the rest: see [an interrupted ripple apply](/ripple/reference/cli/#ripple-apply). On Windows x64, Ctrl+Break and `taskkill /F` end it at once, mid-step, and plain `taskkill` cannot end it: see [an interrupted ripple apply](/ripple/reference/cli/#ripple-apply).

## The complete result

```toml
#:schema https://koinara-ai.github.io/ripple/schemas/ripple.schema.json
version = 1

[daemon]
port = 7475
wake = "herdr"

[[agent]]
name = "coordinator"
harness = "claude-code"
mcp_config = ".ripple/coordinator.mcp.json"

[[agent]]
name = "builder-1"
harness = "opencode"
mcp_config = "../app/opencode.json"

[[agent]]
name = "builder-2"
harness = "opencode"
mcp_config = "../app-2/opencode.json"

[skill]
install = ["user"]
```

```sh
ripple config check
ripple serve --config ripple.toml   # in its own terminal
ripple apply --dry-run
ripple apply
```
