# Ripple as a harness plugin: formats, tokens, the binary, release and fit

All sources were read on **2026-12-11**. Open-source harnesses were read from their own repositories at a pinned commit, from a local checkout of that commit. Closed-source harnesses were read from their docs, fetched as Markdown on that date. Quotes are verbatim. Reference-style links (for example `[cc-mcp]`) and link prefixes (for example `[omp]`, followed by a path and line numbers) resolve to the Sources list at the end. "Inference" marks a conclusion drawn from the quotes, not something a source says. Claims that no source settles are listed in section 9.

The question, from issue #132: can Ripple ship as a plugin that brings an agent the `ripple` skill and the MCP entry for the local daemon in one install, with no token inside the plugin? The MCP entry is Streamable HTTP to `http://127.0.0.1:7475/mcp`, with the agent's token as `Authorization: Bearer <token>` (ADR 0002) and the optional Herdr headers `Ripple-Herdr-Pane` and `Ripple-Herdr-Socket` (ADR 0022). Ripple's version at the time is 0.2.0.

## Versions read

| Harness | Version | What was read |
| --- | --- | --- |
| Claude Code | 2.1.345 (`claude --version`) | Docs at code.claude.com, fetched 2026-12-11, and the probe of section 7 |
| OMP (Oh My Pi) | 19.5.0 (latest release); the probe ran 19.4.11 | `can1357/oh-my-pi` at `90af7f9f98e59547a8b1855a32982c2ef8c698cd`, and the probe of section 8 |
| OpenCode | 2.5.1 (GitHub release, 2026-12-09) | `anomalyco/opencode` at `2e32fd96c02803ccbd13ab05908eff3fc628ccbe`. The npm `opencode-ai` `latest` tag still says 1.19.6, the V1 line |
| Pi | 1.9.1 (2026-12-10) | `earendil-works/pi` at `7b3466d13856a59510d5c52c7138e1214b6a4f29` |
| Codex CLI | rust-v0.177.1 (2026-12-11) | `openai/codex` at `007add6ac622679272a4a414bee8ff1bc661b20f`, and the live docs, which state no version |
| Gemini CLI | v0.73.0 (2026-12-08) | `google-gemini/gemini-cli` at `3b93d2adadb078e516eb71c51b97d5150ff05c15` |
| Copilot CLI | v1.0.124 (2026-12-09) | Closed source. `github/docs` at `670f79d1998c3d8f0ad13a6c890e88ad0a85e68b`, and `github/copilot-cli` at `10bd9d3b484fb6b27ebe403952f59c9510c288c2` for the changelog |
| Cursor | 3.34.8 (editor), `2026.12.10-bbb5732` (`cursor-agent`) | Closed source. Docs at `cursor.com/docs/*.md`, which redirect to `docs.grok.com/build/agents-window/...` and call the product "Grok Build" |
| Grok Build Terminal UI | not determined | Docs at `docs.grok.com/build/features/...` |
| goose | v1.63.0 (2026-12-10) | `aaif-goose/goose` at `24f442d486b0d574f5dc5220d6eac1765166a184`; the plugin files are identical at the tag |
| Factory Droid | 1.32.3 | Closed source. Docs at `docs.factory.com/harness/*.md` |
| Qwen Code | v0.29.9 (2026-12-10) | `QwenLM/qwen-code` at `6467eef0e0bbc420cb840c2780055c82b5742068` |
| Herdr | v0.9.5 (2026-10-14) | `herdrdev/herdr` at tag commit `2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01` |

Amp, Kiro, Warp, Zed, Crush, Kilo Code, Cline and Roo Code were searched for a plugin format that reads Claude Code's, and none was found (section 2.3).

## 1. Comparison

"Claude format" means a `.claude-plugin/plugin.json` plugin with a `.mcp.json`, listed in a `.claude-plugin/marketplace.json`.

| Harness | What a plugin carries | MCP over HTTP with headers | Token mechanism, with no token in the plugin | Install and update | Versioning | Names | Reads the Claude format |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code | Skills, agents, hooks, MCP and LSP servers, monitors, commands, `bin/` executables, themes | Yes: `.mcp.json`, `url` and `headers` | `${VAR}` and `${VAR:-default}` from the session's environment; `userConfig` with `sensitive`; `headersHelper` | Marketplace (git, GitHub, URL, npm, archive, local); auto-update off for third-party marketplaces by default | `version` in `plugin.json`, then in the entry, then the commit SHA | `mcp__plugin_<plugin>_<server>__<tool>`; skill `<plugin>:<skill>` | Its own format |
| OMP | Skills, commands, agents, rules, hook factories, tools, MCP, LSP, DAP | Yes: `.mcp.json` | `${VAR}` and `${VAR:-default}` | Marketplace (git, GitHub, local, catalog URL); `marketplace.autoUpdate` default `notify`, which only logs; upgrade-all and auto-update skip a remote entry with no catalog `version`, and a named `omp plugin upgrade <plugin>@<marketplace>` always reinstalls | Install: catalog `version` of a remote entry, then `plugin.json`, then `package.json`, then the SHA; update checks: a remote entry's catalog `version` only | `mcp__<plugin>_<server>_<tool>`; skill not prefixed | **Yes**, probed |
| OpenCode | Code: tools, hooks, commands, agents; MCP and skills only through code transforms | Only from plugin code | `{env:VAR}`, no default, unset gives `""`, resolved by one shared background service per user | npm or git package; unpinned packages update on start and every 24 h | npm or git version | `<server>_<tool>`, Code Mode `tools.<server>.<tool>` | No |
| Pi | Packages: extensions, skills, prompts, themes; MCP only from extension code | Only from extension code | `${VAR}`, no default; unset throws | npm, git, local; no auto-update for `pi install` | npm or git ref | `mcp__<server>__<tool>` | No |
| Codex CLI | Skills, MCP, apps, hooks, commands | Yes, in Codex's own schema: `bearer_token_env_var`, `env_http_headers` | Environment variable *names*, no `${}` syntax; `http_headers_helper` | Marketplace; Git marketplaces refreshed at startup | `version` in `plugin.json`, in the cache path | `mcp__<server>__<tool>`; skill `<plugin>:<skill>` | Reads the catalog and manifest, but a Claude `headers` key is not part of its MCP schema |
| Gemini CLI | Extensions: MCP, context file, commands, hooks, skills, agents, policies, settings | Yes: `url` or `httpUrl` with `headers` | `$VAR`, `${VAR}`, `${VAR:-default}`; extension `settings` with `sensitive` | GitHub repo or release, local; auto-update opt-in per extension | `version` required; updates found by release tag or commit | `mcp_<server>_<tool>`; skill not prefixed | No |
| Copilot CLI | Agents, skills, hooks, extensions, MCP, LSP | Yes | `${VAR}`, `${VAR:-default}` in user MCP config; an Agent Plugins remote server is passed through literally | Marketplace; auto-update only for `awesome-copilot` or opted-in marketplaces | Optional `version`; entry `ref` or `sha` | `<server>-<tool>`; skill not prefixed | **Yes**, per its docs; header expansion in a legacy plugin unverified |
| Cursor (editor, `cursor-agent`) | Rules, skills, agents, commands, MCP, hooks | Yes: `mcp.json` | User config `${env:NAME}`; plugin `${VAR}` filled from team-wide dashboard variables | Marketplace (reviewed), team marketplaces | Optional `version` | `plugin-<plugin>-<server>` | Not documented |
| Grok Build TUI | Same as Claude Code, per its docs | Yes | `${VAR}`, `${VAR:-default}` | Claude marketplaces | Not read | Not read | **Yes**, per its docs |
| goose | Skills, hooks; plugin MCP servers are stdio only | No, not from a plugin | Only in `config.yaml` extensions, through `env_keys` | `git clone` of the default branch; `--auto-update` every 24 h | Manifest `version`, no ref pinning | Skill `<plugin>:<skill>`; tools `<key>__<tool>` | No; it detects a `.mcp.json` repo as Open Plugins and rejects HTTP entries (inference) |
| Factory Droid | Skills, commands, droids, output styles, hooks, MCP | Yes | `${NAME}` only, no default; unset fails the connection | Marketplace, `#ref` or `@sha` | Not read | Plugin id `<plugin>@<marketplace>` | **Yes**, per its docs |
| Qwen Code | Converted extensions | Yes, `type: http` converted to `httpUrl` | `$VAR`, `${VAR}`, no default; unset left literal | Installs Claude marketplaces by converting them | Not read | Skill `<extension>:<skill>` | **Yes**, converted at install |
| Herdr | `herdr-plugin.toml`: build, startup, actions, events, panes | No MCP field | Sets `HERDR_PANE_ID` and `HERDR_SOCKET_PATH` in every pane it starts | GitHub shorthand | Not read | Not applicable | Not applicable |

## 2. Formats (question 1)

### 2.1 What a plugin can carry

**Claude Code.** "A Claude Code plugin is a directory of skills, agents, hooks, MCP servers, or other components that Claude Code installs and loads as one unit." [cc-plugins] The components page adds commands, LSP servers, executables in `bin/`, themes, output styles, channels and monitors [cc-components]. Remote MCP servers take `url` and `headers`, and environment references expand there: "You can reference an environment variable in a server's `command`, `args`, `env`, `url`, or `headers` value" [cc-mcp]. A plugin can be one skill: "A plugin with `SKILL.md` at its root, no `skills/`, and no `skills` key loads as a single skill" [cc-manifest]. Its name then comes from the frontmatter: "Set `name` in its frontmatter, because otherwise a marketplace install names the skill after its cache directory rather than your plugin" [cc-components]. A manifest is optional and carries metadata, `userConfig` and components declared outside their default folders [cc-manifest].

**OMP.** "A **plugin** is a directory containing Claude/OMP plugin content such as skills, commands, agents, rules, hooks, tools, MCP servers, LSP servers, or DAP adapters." ([omp] `docs/marketplace.md#L18`) Its MCP servers come from the plugin's `.mcp.json` ([omp] `packages/coding-agent/src/discovery/claude-plugins.ts#L461-L470`). Hooks are not Claude Code's `hooks.json`: OMP loads only JS or TS factories from `hooks/pre` and `hooks/post` (`claude-plugins.ts#L391-L410`). The same rule as Claude Code for a skill at the plugin root is in its loader: "a plugin with no `skills` manifest path and no `skills/` directory whose root holds a `SKILL.md` is itself a single skill" (`claude-plugins.ts#L262-L264`).

**OpenCode.** A plugin is code, not a manifest: "A plugin is one package with a server part, a TUI part, a GUI part, or any combination." ([oc] `services/site/src/docs/content/build/plugins/index.mdx#L6-L46`) It reaches MCP only through code: "Plugins manage MCP servers only through transforms. Use `editor.set` to add or replace a server" (`build/plugins/server.mdx#L596-L630`), and skills through `ctx.skill.transform` (`server.mdx#L909-L940`).

**Pi.** "Pi packages install and distribute extensions, skills, prompt templates, and themes as one unit." ([pi] `packages/coding-agent/docs/packages.md#L1-L74`) MCP comes only from extension code: "Extensions can add servers for the current session with `pi.registerMcpServer(name, config)`" (`docs/mcp.md#L287-L291`).

**Codex CLI.** "A plugin can contain one or more of these parts: - **Skills:** ... - **MCP servers:** ... - **Browser extensions:** ... - **Hooks:**" [codex-plugins]. The default MCP file is `.mcp.json`: `const DEFAULT_MCP_CONFIG_FILE: &str = ".mcp.json";` ([codex] `codex-rs/core-plugins/src/loader.rs#L76`).

**Gemini CLI.** An extension is a folder with `gemini-extension.json`. It carries `mcpServers` ("all MCP server configuration options are supported except for `trust`"), a context file, commands, hooks in `hooks/hooks.json`, skills in `skills/`, agents and policies ([gemini] `docs/extensions/reference.md#L130-L177`, `#L255-L302`). Remote servers take `url` with `type: "http"` and `headers` (`docs/tools/mcp-server.md#L161-L166`).

**Copilot CLI.** Agents, skills, hooks, extensions, "MCP server configurations" and LSP servers ([ghdocs] `content/copilot/concepts/customizations/plugins.md#L36-L41`). A manifest whose `$schema` names Agent Plugins 1.0 or 1.1 loads in that format; any other loads as "legacy" ([ghdocs] `content/copilot/reference/copilot-cli-reference/cli-plugin-reference.md#L123`).

**Cursor.** "Plugins package rules, skills, agents, commands, MCP servers, and hooks into distributable bundles." [cursor-plugins] Two formats: the open Agent Plugins format, with `plugin.json` at the root, and `.cursor-plugin/plugin.json`. "Both formats place `mcp.json` at the plugin root." [cursor-ref]

**goose.** The docs list "skills, hooks, or both" [goose-plugins]. The source also loads plugin MCP servers, but only stdio ones: each entry needs a `command` and becomes `ExtensionConfig::Stdio` ([goose] `crates/goose/src/plugins/mcp_servers.rs#L15-L30`, `#L149-L150`). Inference: a goose plugin cannot carry Ripple's HTTP entry.

**Herdr.** "A plugin is a directory with a `herdr-plugin.toml` manifest and commands Herdr can launch." Its sections are `[[build]]`, `[[startup]]`, `[[actions]]`, `[[events]]`, `[[panes]]` and `[[link_handlers]]`, with no MCP field ([herdr] `docs/versions/0.9.5/website/src/content/docs/plugins.mdx#L54-L100`). It can run a command; it cannot put an MCP entry into the agents in its panes.

### 2.2 Install, update and versioning

**Claude Code.** A marketplace lists plugins and where to fetch each. Plugin sources are a relative path inside the marketplace, `github`, `url`, `git-subdir`, `npm`, `archive` and `command` [cc-mkt-ref]. `github`, `url` and `git-subdir` take `ref` ("a branch or tag") and `sha` ("a full 40-character lowercase commit SHA") [cc-mkt-ref]. A copied plugin goes to `cache/<marketplace>/<plugin>/<version>/`, and "Files outside the plugin directory aren't copied" [cc-loading].

The version decides whether a user gets new files. "`claude plugin update` and background auto-update compute the version again and don't replace the cached copy when it matches what `installed_plugins.json` records." [cc-loading] The order is: "1. The `version` field in the plugin's manifest comes first 2. Then the `version` field in the plugin's marketplace entry 3. When neither is set, the version comes from the source type", which for `github`, `url` or `git-subdir` is "The commit SHA of the source, shortened to 12 characters" [cc-loading]. So "a manifest that pins `"version": "1.0.0"` keeps every user on the cached copy until its author changes the string, however many commits they push" [cc-loading]. The host page says: "Don't set `version` in both `plugin.json` and the marketplace entry. If you do, Claude Code uses the `plugin.json` value without warning" [cc-host].

Auto-update: "In an interactive session, after you send your first message, Claude Code waits a random delay of up to ten minutes. It then refreshes every marketplace with auto-update on" [cc-loading]. The default is "on for Anthropic's official marketplaces such as `claude-plugins-official` ... and off for every other marketplace" [cc-loading], and "`marketplace.json` has no field to turn it on" [cc-host]. Without it, users update with `/plugin marketplace update <name>` or `claude plugin update <plugin>@<name>` [cc-host]. A version that is replaced stays on disk for a while: "It removes that directory in a background cleanup 14 days later, so a session that already loaded the old version keeps running." [cc-loading]

To hold users on a version: "`ref` and `sha` on the plugin entry", "`#<ref>` on the add command", or `<plugin>--v<version>` tags [cc-host].

**OMP.** "`marketplace.autoUpdate` controls startup checks: `off`, `notify` (default), or `auto`. ... Despite its name, current `notify` mode writes update availability only to the debug log" ([omp] `docs/marketplace.md#L231`). "Install version resolution tries catalog `version`, `.claude-plugin/plugin.json`, root `plugin.json`, then `package.json`; it then falls back to the source definition's first seven SHA characters or `0.0.0`." (`docs/marketplace.md#L137`) Plugin sources include `git-subdir` with `ref` and `sha` (`docs/marketplace.md#L180-L210`). The marketplace add command lists no `#ref` form (`docs/marketplace.md#L84-L96`).

Updates of a remote source read only its catalog entry: "Remote sources are readable only after cloning, so an update check sees the catalog entry alone (`pluginDir` undefined): installs put the entry's version first and checks resolve nothing else" ([omp] `packages/coding-agent/src/extensibility/plugins/marketplace/manager.ts#L604-L607`). "Plugins whose catalog side declares no version are skipped" (`manager.ts#L755-L758`), and the docs say "Upgrading all plugins compares only catalog entries that declare `version`" (`docs/marketplace.md#L227`). A named upgrade is different: "naming a plugin always forces a reinstall of the catalog's current version" (`docs/marketplace.md#L82`). At install, a `git-subdir` entry with no catalog `version` records the cloned plugin's `.claude-plugin/plugin.json` version (`manager.ts#L375`, `#L612-L626`). So for a remote entry without a catalog `version`, OMP's upgrade-all and `marketplace.autoUpdate` never update the plugin, and `omp plugin upgrade <plugin>@<marketplace>` always does.

**OpenCode.** "A package updates itself when it names what to follow: `name@latest`, a version range ... a Git branch ... OpenCode checks it on startup and every 24 hours, installs a newer version, and reloads it." "Exact versions and commit hashes are pinned." ([oc] `services/site/src/docs/content/plugins.mdx#L110-L117`)

**Pi.** "Versioned npm specifications are pinned. Git tags and commits are also pinned" ([pi] `packages/coding-agent/docs/packages.md#L9-L42`). Only one-off `-e` packages are checked on every start (`packages.md#L31`).

**Codex CLI.** "Marketplace sources can be GitHub shorthand (`owner/repo` or `owner/repo@ref`), HTTP or HTTPS Git URLs, SSH Git URLs, or local marketplace root directories." [codex-build] At startup Codex refreshes every configured Git marketplace in the background ([codex] `codex-rs/core-plugins/src/manager.rs#L3363`, `marketplace_upgrade.rs#L124`), and "During marketplace refresh, Codex can install or refresh files for configured plugins, even when `enabled = false`." [codex-build] The cache path is `~/.codex/plugins/cache/$MARKETPLACE_NAME/$PLUGIN_NAME/$VERSION/` [codex-build].

**Gemini CLI.** Install copies the extension, and updates are manual unless `--auto-update` was given at install ([gemini] `docs/extensions/reference.md#L18-L26`; `packages/cli/src/ui/hooks/useExtensionUpdates.ts#L138`). "When an update changes what the extension adds, Gemini CLI asks for your consent again" (`reference.md#L85-L97`). Updates are found by "the latest release tag" for GitHub releases, by `git ls-remote` for clones, and by `version` for local installs (`docs/extensions/releasing.md#L232-L237`).

**Copilot CLI.** "First-party plugins—those installed from the built-in `awesome-copilot` marketplace—automatically update at the start of each session", and "A marketplace you've added yourself can opt into the same session-start auto-update" ([ghdocs] `cli-plugin-reference.md#L94`, `#L99`). "Pin to a `sha` for reproducible installs" (`#L385`).

**goose.** `goose plugin install <git url>`, with `--auto-update` checked every 24 hours ([goose] `crates/goose/src/plugins/mod.rs#L18`). The install is `git clone --depth 1` with no ref (`mod.rs#L327`). Inference: auto-update follows the default branch head.

**Factory Droid.** "Append `#<ref>` to follow a branch or tag, or `@<40-character-sha>` to pin an exact commit" [factory-plugins].

### 2.3 Which harness reads which format

Harnesses that read Claude Code's marketplace and plugin layout:

- **OMP:** "It is compatible with the Claude Code plugin registry format." A marketplace has "a catalog file at `.omp-plugin/marketplace.json` (preferred) or `.claude-plugin/marketplace.json` (Claude Code-compatible fallback)" ([omp] `docs/marketplace.md#L3-L18`). The probe of section 8 installed a Claude-format plugin from a Claude-format marketplace.
- **Copilot CLI:** "Legacy plugins: `.plugin/plugin.json`, `plugin.json`, `.github/plugin/plugin.json`, or `.claude-plugin/plugin.json` (checked in this order)." The marketplace manifest may be `.claude-plugin/marketplace.json` ([ghdocs] `cli-plugin-reference.md#L393-L394`). Its docs use Anthropic's marketplace as the example: "copilot plugin marketplace add anthropics/claude-code" (`content/copilot/how-tos/copilot-cli/customize-copilot/plugins-finding-installing.md#L100`).
- **Codex CLI:** its marketplace paths include `".claude-plugin/marketplace.json"` and its manifest paths `".claude-plugin/plugin.json"` ([codex] `codex-rs/core-plugins/src/marketplace.rs#L22-L27`; `codex-rs/exec-server-protocol/src/protocol.rs#L56-L61`). But the plugin `.mcp.json` is read into Codex's own MCP schema (section 3).
- **Factory Droid:** "Droid reads `.factory-plugin/marketplace.json` first and falls back to `.claude-plugin/marketplace.json` for Claude Code compatibility." [factory-plugins]
- **Qwen Code:** "Claude plugins are automatically converted to Qwen Code format during installation" [qwen-ext].
- **Grok Build Terminal UI:** "Grok automatically reads Claude Code marketplaces, plugins, skills, MCPs, agents, hooks, and instruction files" [grok-skills].

Harnesses that do not: OpenCode and Pi (a search of their sources for `claude-plugin` and `marketplace.json` finds nothing), Gemini CLI (the same search finds nothing; it converts Claude hook configs with `gemini hooks migrate`), goose (its manifests are `.goose-plugin/plugin.json`, `.plugin/plugin.json` and `plugin.json`, [goose] `crates/goose/src/plugins/formats/open_plugins.rs#L14`), and Cursor's editor, whose docs name only root-variable expansion: "Grok Build expands `${CURSOR_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_ROOT}`" [cursor-ref]. Several harnesses read Claude Code's *skill folders* without reading its plugins: OpenCode reads `~/.claude/skills` ([oc] `services/site/src/docs/content/skills.mdx#L47-L49`), and Cursor reads `.claude/skills/` [cursor-skills].

The open Agent Plugins format (`plugin.json` at the root, `mcp.json` at the root) is a second shared format, read by Cursor, Codex, Copilot CLI and goose. It does not help Ripple's token: Codex strips `authorization` from it ([codex] `codex-rs/codex-mcp/src/agent_plugin_config.rs#L19-L21`, `#L272-L276`), Copilot passes its remote values "through literally, with no placeholder or environment-variable expansion" ([ghdocs] `cli-plugin-reference.md#L164`), and OMP says "Portable Agent Plugins use different secret semantics: only `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` are expanded" ([omp] `docs/mcp-config.md#L428`).

### 2.4 How a plugin names what it brings

| Harness | MCP tools from a plugin server `ripple` in a plugin `ripple` | Skill `ripple` from that plugin |
| --- | --- | --- |
| Claude Code | `mcp__plugin_ripple_ripple__<tool>` (probed). The docs: "The full form is `mcp__plugin_<plugin-name>_<server-name>__<tool-name>`" [cc-mcp] | `ripple:ripple` (probed). "Plugin \| `<plugin>/skills/<skill-name>/SKILL.md` \| ... as `/plugin-name:skill-name`" [cc-skills] |
| OMP | `mcp__ripple_ripple_<tool>` (probed). The server is namespaced ``const namespacedName = root.plugin ? `${root.plugin}:${serverName}` : serverName;`` ([omp] `claude-plugins.ts#L643`) and joined "with a SINGLE underscore" (`packages/coding-agent/src/mcp/tool-bridge.ts#L622-L630`) | `ripple`: "Intentionally do NOT prefix skill names with `root.plugin`" (`claude-plugins.ts#L302-L306`) |
| Codex CLI | `mcp__ripple__<tool>`: the prefix is keyed by server name ([codex] `codex-rs/codex-mcp/src/mcp/mod.rs#L90-L93`) | `ripple:ripple` (`codex-rs/ext/skills/src/loader/namespace.rs#L182`) |
| Copilot CLI | `ripple-<tool>`: "The combined name (`serverName-toolName`)" ([ghdocs] `cli-command-reference.md#L1281-L1283`) | `ripple`; a project skill of the same name wins (`cli-plugin-reference.md#L408`) |
| Cursor | Server `plugin-ripple-ripple` in approval prompts [cursor-ref] | Not documented |
| goose | Not applicable (no HTTP) | `ripple:ripple` [goose-plugins] |
| Qwen Code | Not found | `ripple:ripple` [qwen-ext] |

Outside a plugin the names differ again: OpenCode gives `ripple_<tool>` and, in Code Mode, `tools.ripple.<tool>` ([oc] `services/site/src/docs/content/mcp-servers.mdx#L390-L416`), Gemini CLI `mcp_ripple_<tool>` ([gemini] `docs/tools/mcp-server.md#L684-L685`), and Pi `mcp__ripple__<tool>` ([pi] `packages/coding-agent/docs/mcp.md#L80`).

What this means for Ripple: the skill's line "Claude Code names them `mcp__ripple__<tool>`" is false for a plugin install, and an operator's `--allowedTools 'mcp__ripple__*'` does not match the plugin's tools. The probe needed `--allowedTools 'mcp__plugin_ripple_ripple__agents'` (section 7).

## 3. The token (question 2)

No token may live in a plugin or its marketplace, and ADR 0002 gives each agent its own token, with several agents on one machine at once. For each harness: the reference syntax in MCP headers, its default syntax, what happens when the variable is unset, the other mechanisms, whether two concurrent sessions can act as two agents, and what a `401` does.

### 3.1 Claude Code

**Environment references.** "`${VAR}`: expands to the value of environment variable `VAR`"; "`${VAR:-default}`: expands to the value of `VAR` if `VAR` is set, or to `default` if it is unset" [cc-mcp]. An empty value counts as set: "a `${VAR:-default}` reference expands to the empty string rather than to `default`" [cc-mcp]. In a plugin, `${...}` resolves in an HTTP server's "`url`, `headers`, `headersHelper`" [cc-manifest].

**Unset.** "Claude Code reports a missing-variable warning for that server in `claude mcp list` output and uses the unexpanded `${VAR}` text as-is." [cc-mcp] The probe saw exactly that: the daemon received `Bearer ${RIPPLE_TOKEN}` and refused it as `token_invalid` (section 7).

**Credential variables.** "In a remote server's `url` and `headers`, Claude Code reads credential variables from your environment as empty rather than expanding them." The covered names are Claude Code's and the cloud provider's credentials and others "such as `HTTPS_PROXY` and `NPM_TOKEN`". "A name outside this set, such as `API_KEY`, expands as written." [cc-mcp] The docs give no full list. The probe settled it for Ripple: `${RIPPLE_TOKEN}` expands (section 7).

**`userConfig` with `sensitive`.** "`userConfig` declares values Claude Code prompts the user for when the plugin is enabled". With `sensitive: true` it "masks input and stores the value in secure storage instead of `settings.json`" [cc-manifest]. "`${user_config.KEY}`: substituted in MCP server config" [cc-manifest]. Non-sensitive values go "under `pluginConfigs` in the user's `settings.json`. Sensitive values go to the platform's secure credential store instead." The settings page "lists which settings files `pluginConfigs` is read from" [cc-manifest]: the user, project or local scope. Inference: no source describes a per-session value, so two concurrent sessions in one project would send the same token. It keeps the token out of the plugin, but it gives those agents one identity, which ADR 0002 rules out.

**`headersHelper`.** "set the server's `headersHelper` to a command. Claude Code runs it when connecting and merges its output into the headers it sends." It runs "fresh on each connection", and after a `401` or `403` on a tool call it re-runs the helper and retries once [cc-mcp]. Two limits apply to a plugin's helper. It "can't reference the plugin's `${user_config.*}` values, because the command runs through a shell" [cc-mcp]. And "A `headersHelper` that a repository or plugin supplies is a command you didn't write, so Claude Code runs it without the credential variables from your environment", which removes "every variable from your environment whose name looks like a credential, such as a name with `TOKEN`, `SECRET`, `PASSWORD`, `KEY`, or `AUTH` in it" [cc-mcp]. So a plugin's helper cannot read `RIPPLE_TOKEN`. It would have to read a token file, and it would need to know which agent's file, which only the session's environment can tell it. A helper is also code that runs on every connection.

**Two agents at once.** Yes with `${RIPPLE_TOKEN}`: two sessions started together with the same plugin and their own tokens answered as `probe` and `probe-two` (section 7). No with `userConfig` (inference above).

**`401`.** "If you configured `headers.Authorization` for the server and the server rejects that header, Claude Code reports the connection as failed instead of falling back to OAuth." [cc-mcp] Probed: the server shows `failed`, with no tools and no sign-in (section 7).

### 3.2 OMP

**References.** A plugin's `.mcp.json` headers go through `expandEnvVarsDeep` ([omp] `claude-plugins.ts#L687-L688`), which "Supports ${VAR} and ${VAR:-default} syntax". "`${VAR:-default}` follows POSIX `:-`: the default applies when the variable is unset OR empty. Plain `${VAR}` keeps the value verbatim (even an empty one) and stays literal when unset." ([omp] `packages/coding-agent/src/discovery/helpers.ts#L533-L547`) Probed: `${RIPPLE_TOKEN}` expands (section 8). OMP's own `mcp.json` also allows a `!command` value, refreshed once after a `401` or `403` (`docs/mcp-config.md#L406-L436`); that applies to OMP's files, not to Claude-format plugins.

**Prompts.** No `userConfig` support was found. Plugin settings marked `secret` are kept in a lockfile written `0600` (`docs/marketplace.md#L254`).

**Two agents at once.** "Every configured server is hosted by the per-user omp daemon and each session attaches to it." "Remote servers are shared between sessions that send the same URL and headers" (`docs/mcp-config.md#L125`, `#L145`). Different tokens mean different headers, so different connections. Probed: two sessions with their own tokens answered `probe` and `probe-two` (section 8).

**`401`.** "An explicitly configured `Authorization` header (case-insensitive) disables automatic URL-keyed fallback." (`docs/mcp-config.md#L267`) "A 401/403 from a remote server ... calls the manager's refresh hook once; fresh headers retarget the link and the request is retried once." (`docs/mcp-runtime-lifecycle.md#L60`) Probed: the server's tools are absent (section 8).

### 3.3 OpenCode

**References.** "Use `{env:NAME}` for environment substitution. Shell expressions such as `$NAME` are not expanded in JSON strings" ([oc] `services/site/src/docs/content/mcp-servers.mdx#L125`). "If the environment variable is not set, it will be replaced with an empty string." (`config.mdx#L596`) The name runs to the first `}`: `text.replace(/\{env:([^}]+)\}/g, ...)` (`packages/core/src/config/variable.ts#L27-L31`), so there is no default syntax. `{file:path}` also works and gives `""` when the file is missing (`variable.ts#L74-L80`).

**Prompts.** Plugins take `options` from their config entry; there is no declarative secret prompt (`build/plugins/server.mdx#L63-L91`).

**Two agents at once.** Not by default. "By default, OpenCode discovers or starts one shared background server for your user account. Every local OpenCode client connects to that server" (`cli/index.mdx#L47-L50`), and "Shell exports affect a background service only when that service starts from the shell." (`network.mdx#L20-L23`) So every session sees the token of the shell that started the service. The escapes are `opencode service set disabled true` or `--standalone` (`cli/index.mdx#L59-L63`; `cli/commands.mdx#L6`). Inference: a per-worktree `{file:...}` reference in a project config could also give each worktree its own token, because connections are shared only when "the URL, headers, OAuth settings and signed-in account" match (`mcp-servers.mdx#L363-L388`).

**`401`.** OAuth is on for remote servers unless `oauth: false` (`mcp-servers.mdx#L23`, `#L194`). In the source, a `401` or `403` ends the connection in `needs_auth` and is not retried (`packages/core/src/mcp/client.ts#L1155-L1160`).

### 3.4 Pi

`${VAR}` and `$VAR`, or a whole-value `!command` ([pi] `packages/coding-agent/docs/mcp.md#L84`). There is no default: a name that is not a plain identifier stays literal (`src/core/resolve-config-value.ts#L11`, `#L56-L61`), and an unset variable throws: ``throw new Error(`Failed to resolve ${description} from environment variable: ${missingEnvVars[0]}`)`` (`resolve-config-value.ts#L242-L246`). So an optional Herdr header cannot be written in `mcp.json`. Each `pi` is its own process, so a per-session `RIPPLE_TOKEN` works (inference from `runtime.ts#L124`). OAuth applies only to servers with no `Authorization` header (`docs/mcp.md#L146`).

### 3.5 Codex CLI

**References.** No `${}` syntax. "`bearer_token_env_var` (optional): Environment variable name for a bearer token to send in `Authorization`", and "`env_http_headers` (optional): Map of header names to environment variable names" [codex-mcp]. An unset or blank `env_http_headers` variable omits its header ([codex] `codex-rs/rmcp-client/src/utils.rs#L130-L135`), which serves the Herdr headers. An unset `bearer_token_env_var` is an error: `"Environment variable {env_var} for MCP server '{server_name}' is not set"` (`codex-rs/codex-mcp/src/rmcp_client.rs#L1225-L1227`).

**The Claude format does not carry the token into Codex.** Plugin `.mcp.json` entries are deserialized into Codex's `McpServerConfig` (`codex-rs/codex-mcp/src/plugin_config.rs#L188`), whose fields are `http_headers`, `env_http_headers`, `bearer_token_env_var` and `http_headers_helper`, with no `headers` (`codex-rs/config/src/mcp_types.rs#L405-L420`). Unknown fields are refused only in the JSON Schema (`#[schemars(deny_unknown_fields)]`), not by serde. Inference: Claude's `headers` is ignored, and the server connects without a token.

**Helper.** "`http_headers_helper` (optional): Local command that prints a JSON object of header names and string values ... After a same-origin POST returns `401` or `403`, it refreshes the headers once" [codex-mcp].

**Two agents at once: at risk.** The TUI attaches by default to a shared background daemon (`codex-rs/features/src/lib.rs#L1277-L1281`), which reads the environment it started with. Inference: sessions sharing it share one `RIPPLE_TOKEN`; `--no-daemon` or a separate `CODEX_HOME` avoids it (`codex-rs/tui/src/daemon_startup.rs#L81-L82`).

**`401`.** With `bearer_token_env_var` set, OAuth is skipped (`codex-rs/rmcp-client/src/auth_status.rs#L157-L159`). "Run `codex mcp login <server-name>` separately to start an MCP OAuth login." [codex-mcp]

### 3.6 Gemini CLI

**References.** At extension load, headers are resolved against the extension's stored settings, then `process.env`: "Replaces $VAR_NAME, ${VAR_NAME}, and ${VAR_NAME:-DEFAULT_VALUE} ... If the environment variable is not defined and no default value is provided, the original placeholder is preserved." ([gemini] `packages/cli/src/utils/envVarResolver.ts#L9-L12`; `packages/cli/src/config/extension-manager.ts#L884-L885`) At connect time a second pass expands what is left against a sanitized environment that drops any name matching `/TOKEN/i`, `/KEY/i`, `/AUTH/i` and others, and turns missing variables into `""` (`packages/core/src/tools/mcp-client.ts#L1148-L1159`; `packages/core/src/services/environmentSanitization.ts#L112-L123`). Inference: an exported `RIPPLE_TOKEN` resolves in the first pass; an unset one is sent as `Bearer `. Not run.

**Prompts.** An extension declares `settings`; "`sensitive`: If `true`, the value is stored in the system keychain and obfuscated in the UI." (`docs/extensions/reference.md#L228-L229`) Values are per user or per workspace (`packages/cli/src/config/extensions/extensionSettings.ts#L38-L59`), and they win over `process.env` (`envVarResolver.ts#L46`). So a token declared as a setting is one per user or workspace.

**Two agents at once.** Yes if the token comes from each process's environment and is not declared as a setting (inference from `envVarResolver.ts#L46-L49`).

**`401`.** Without `oauth.enabled` the CLI tells the user to run `/mcp auth <server>` and does not open a browser (`mcp-client.ts#L2152-L2157`, `#L1891-L1894`).

### 3.7 Copilot CLI

User MCP config: "`$VAR`", "`${VAR}`", "`${VAR:-default}`" ([ghdocs] `content/copilot/reference/copilot-cli-reference/cli-config-dir-reference.md#L105-L111`), and "`headers` ... Supports variable expansion." (`cli-command-reference.md#L1169`) For an Agent Plugins plugin, remote values "are passed through literally" (`cli-plugin-reference.md#L164`). The docs do not say which applies to a legacy plugin such as a Claude-format one. No `userConfig`, `settings` or header helper was found for plugins. A bare `401` puts the server in the `/mcp auth` picker ([copilot-cli] `changelog.md#L1750`). Concurrent sessions: inference only, each process reads its own environment.

### 3.8 The other harnesses

- **Cursor:** user config `${env:NAME}` in `headers` [cursor-mcp]. A plugin's `mcp.json` uses `${VAR}` "plugin variable" placeholders whose values "Team admins set ... in the dashboard" and which are "shared by the whole team" [cursor-ref], [cursor-mcp]. Inference: one token per team, which ADR 0002 rules out.
- **Grok Build TUI:** "Grok expands `${VAR}` (and `${VAR:-default}`) in `url`, `command`, `args`, `env`, and `headers`" [grok-mcp].
- **Factory Droid:** "Only the `${NAME}` form is supported; there is no default-value syntax." "If a referenced variable is unset, the connection to that server fails" [factory-mcp]. So the Herdr headers fail outside Herdr.
- **Qwen Code:** "If the environment variable is not defined, the original placeholder is preserved." ([qwen] `packages/core/src/utils/envVarResolver.ts`) No default syntax.
- **goose:** headers are substituted only from the extension's declared `envs` and `env_keys` ([goose] `crates/oi-kit-agent/src/extension.rs#L399`), and a `401` starts an OAuth attempt even when headers are set (`crates/oi-kit-agent/src/mcp/streamable_http.rs#L28`, `#L633-L651`). Moot for plugins, which cannot carry HTTP.

### 3.9 Summary

Only a reference to the session's environment lets two concurrent sessions be two agents, in every harness that supports one. Every prompt mechanism (`userConfig`, Gemini's `settings`, Cursor's variables, OMP's secret settings) stores one value per user, workspace or team. Header helpers need a file per agent and run code. The Claude format's `${RIPPLE_TOKEN}` works in Claude Code and OMP (both probed), and the same reference is documented for the Grok Build TUI and Copilot CLI's own config, but not settled for the other readers of the format.

## 4. The binary (question 3)

The plugin installs configuration; the daemon is the `ripple` binary, and the operator starts it (ADR 0013).

**What the formats offer.**
- No format has an install step for a binary. Claude Code fetches npm sources "without running install scripts" [cc-mkt-ref]; OMP installs marketplace dependencies with `--ignore-scripts` ([omp] `packages/coding-agent/src/extensibility/plugins/marketplace/cache.ts#L58-L63`); OpenCode with `ignoreScripts: true` ([oc] `packages/util/src/npm.ts#L285`); Codex "without running lifecycle scripts" [codex-build]; Factory runs "`npm install --ignore-scripts`" [factory-plugins]. Pi is the exception: its package installs pass no `--ignore-scripts` ([pi] `src/core/package-manager.ts#L2032-L2079`), so npm's lifecycle scripts run (inference).
- What remains is code that runs every session: a `SessionStart` hook (Claude Code, Codex, Gemini CLI, Copilot CLI, Cursor, goose), extension code (OpenCode, Pi, OMP), or a stdio MCP command. Claude Code can also put files of a plugin's `bin/` on the Bash tool's `PATH` [cc-components], which would mean committing a binary per platform to the marketplace.
- Cursor's marketplace states the opposite stance: "Plugins are lightweight by design. They're largely markdown files and supporting files for skills ... No binaries are shipped." [cursor-security]

**Option A: the plugin expects `ripple` installed.** The plugin holds Markdown and JSON only and runs nothing. Its MCP entry points at a daemon the operator started (ADR 0013). If the daemon is down or the binary missing, the server shows `failed` and the skill still loads (section 7), so the agent can tell its operator. A hook could check for the binary, but in Claude Code a plugin hook is code the user did not write, and Codex refuses to run a plugin's hooks "until the user reviews and trusts the current hook definition" [codex-build].

**Option B: the plugin installs `ripple`, verified against `SHA256SUMS`.** A hook would download the release asset and check it against `SHA256SUMS`. The risks:
- `SHA256SUMS` comes from the same GitHub release as the asset. It proves the download is intact, not who built it. Anyone who can publish a release or change its assets can change both.
- Ripple signs nothing and publishes no build attestations today. `.github/workflows/release.yml` builds the assets, writes `SHA256SUMS` and checks each asset against it, and nothing else.
- A plugin that updates itself changes code that runs on the user's machine. With auto-update on (a user toggle in Claude Code, `auto` in OMP), a changed hook in the marketplace's branch runs at the next session, with no review in Claude Code. The hook would then replace the binary that opens the store of every agent's messages and token hashes.
- It conflicts with ADR 0013's model: installing and upgrading the binary are operator acts, and the upgrade restarts the daemon (ADR 0019).

**Option A still trusts the plugin with every token.** A plugin of Markdown and JSON runs no code of its own, but its `.mcp.json` sets the URL and the header that carry `RIPPLE_TOKEN`, and its `SKILL.md` tells every agent what to do. Whoever can change what an update fetches can change both: in the layout of section 5.5, anyone who can move the release ref, or change the catalog on the default branch, which names the source repository, path and ref. On the next update every agent's token could go to another URL. The guards available are on Ripple's side: only the release workflow may move the release ref (a branch ruleset keeps anyone else from pushing it), updates stay explicit (the docs recommend no auto-update), and a test in `bun run validate` pins the plugin's server, URL host, `Authorization` header and catalog source.

## 5. Where the plugin lives and how it is released (question 4)

### 5.1 In this repository or a separate one

A marketplace is "a catalog that lists plugins and where to fetch each one" [cc-plugins], at `.claude-plugin/marketplace.json`: "The directory that contains `.claude-plugin/` is called the marketplace root, and every relative plugin source resolves from it" [cc-mkt-ref].

- **In this repository:** one more file at the root, released and reviewed with the product. The skill, the plugin and the binary come from one tag. Its add command is `/plugin marketplace add <owner>/ripple`.
- **A separate repository:** a second repository to release in step, and the skill must be copied into it, since relative sources cannot leave the marketplace and `git-subdir` fetches one subdirectory of another repository [cc-mkt-ref]. It would let the marketplace list other plugins, which Ripple does not have.

### 5.2 While the repository is private

"When a user adds, installs from, or updates your marketplace, Claude Code runs `git` on their machine with interactive prompts turned off and relies on whatever credentials that machine already holds. Claude Code has no git token of its own, and `marketplace.json` has no field for one." [cc-host] Over SSH, "the key must work without a passphrase prompt"; over HTTPS, "A credential the helper already stores works; one it would have to ask for fails. On GitHub, `gh auth login` followed by `gh auth setup-git` stores one." [cc-host] A `GITHUB_TOKEN` in the environment "alone doesn't authenticate the background check" [cc-host]. OMP clones with the git CLI, "git CLI under the hood for credential parity" ([omp] `packages/natives/native/vcs.d.ts#L71`), with `GIT_TERMINAL_PROMPT=0` and askpass rejected (`crates/vcs/src/git/cli.rs#L10-L13`, `#L218-L223`). So private repositories work with the same stored, non-interactive credentials (inference). So, while the repository is private, only people with read access and stored non-interactive git credentials can add the marketplace or install from it. The marketplace becomes public with the repository (#72).

Listing Ripple in Anthropic's directory or `claude-plugins-official` ("doesn't take submissions through the directory portal" [cc-publish]), Copilot's `awesome-copilot`, or Cursor's marketplace ("Push your plugin to a public Git repository" [cursor-ref]) is an outward-facing act. It is an option only, and needs the human's go.

### 5.3 Versioning with release-please

Ripple's version comes from `package.json`, and release-please rewrites the version in each `extra-files` entry (`release-please-config.json`). Today both entries are `generic` files whose lines carry the comment `x-release-please-version`, and `scripts/check-version-lines.ts` checks that every marked line holds exactly one plain version. A `plugin.json` cannot carry a comment, so it would be a `json` entry: `{ "type": "json", "path": "<plugin root>/.claude-plugin/plugin.json", "jsonpath": "$.version" }`. The check reads every `extra-files` path as text and finds no marked line in a JSON file, so it would pass it unchecked: it needs a rule for `json` entries, that the value at `jsonpath` exists and is one plain `x.y.z` version.

Claude Code takes the version from `plugin.json` first [cc-loading], so the version must live there and not also in the marketplace entry [cc-host]. OMP's update checks read only a remote entry's catalog `version` (section 2.2). Without one, OMP's update step is the named `omp plugin upgrade ripple@ripple`. With one, release-please would bump `main`'s catalog when the release PR merges, before the release ref moves (section 5.5); OMP takes a remote entry's version first at install, so an update in that window would install the old ref under the new version, and later checks would find nothing newer.

### 5.4 Keeping the skill single-sourced

The skill lives at `skills/ripple/SKILL.md` (ADR 0007). The options, and what each harness copies into its cache:

| Option | What Claude Code copies | What OMP copies | Cost |
| --- | --- | --- | --- |
| **The skill folder is the plugin root**: `skills/ripple/` holds `SKILL.md`, `.claude-plugin/plugin.json` and `.mcp.json`, and the entry's source is `./skills/ripple` | That folder: "A plugin with `SKILL.md` at its root, no `skills/`, and no `skills` key loads as a single skill" [cc-manifest] | That folder, by the same rule ([omp] `claude-plugins.ts#L262-L280`) | Two small files beside the skill. Not probed: the probes used a `skills/ripple/SKILL.md` layout |
| **A symlink** from a plugin folder to `skills/ripple` | The target's content, when it is "Elsewhere within the same marketplace"; for a marketplace added from a local path, "only symlinks that resolve within the plugin's own directory" are kept [cc-host] | `fs.cp(sourcePath, stagingPath, { recursive: true })` ([omp] `cache.ts#L114`), which copies a symlink as a symlink, so a relative link that leaves the plugin breaks (inference). Node's `fs.cp` defaults to `verbatimSymlinks: false`, which rewrites a relative target to an absolute path, here into the temporary clone that the install deletes afterwards (`source-resolver.ts#L186-L206`), so links inside the plugin may break too, if Bun behaves like Node (inference) | Breaks in OMP and in local testing |
| **A copy** committed in a plugin folder, kept equal by a check | The copy | The copy | Two copies of the skill, and a check that fails when they differ |
| **The repository root as the plugin root** (`"source": "./"`) with `skills` naming `./skills/ripple` | The whole repository: "Claude Code copies the plugin into `cache/<marketplace>/<plugin>/<version>/`" [cc-loading] | The whole repository | Every user caches the source tree, and a `.mcp.json` at the repository root would also be the project `.mcp.json` of everyone who works on Ripple |
| **Fields in the marketplace entry** (`strict: false`, components in the entry) | Whatever the source points at; the entry only declares components [cc-mkt-ref] | Not read | Does not remove the need for a source that holds the skill |

### 5.5 Keeping the plugin's skill matched to the binary

ADR 0007 says the skill comes from the same release as the daemon. Two ways to point the marketplace:

- **Track `main`.** A relative source reads the catalog's own commit, which is the default branch unless the user adds the marketplace at a ref: "To pin a branch or tag of a GitHub or git-URL marketplace, tell users to append `#<ref>`" [cc-host]. `plugin.json`'s version changes only in a release commit, so existing installs keep their copy between releases. But a fresh install, or an update that runs after more commits have landed, gets `main`'s skill under the last release's version. ADR 0019's check compares version strings (`This skill is for Ripple <version>.` against the daemon's `version` from `agents`), so it cannot see that drift.
- **Pin to releases.** The entry's source names a ref that only release tags reach, for example `{ "source": "git-subdir", "url": "<repository>.git", "path": "skills/ripple", "ref": "<release ref>" }`. Claude Code and OMP both accept `git-subdir` with `ref` ([cc-mkt-ref]; [omp] `docs/marketplace.md#L199-L208`). The plugin then holds exactly a release's skill, and its version string is that release's. A plugin older or newer than the daemon shows as a version mismatch, which ADR 0019's check catches: the agent tells its operator once. Claude Code's docs advise otherwise for a plugin in the marketplace's own repository: "Use a relative path for a plugin in a subdirectory of the marketplace repository itself. Use `git-subdir` for a subdirectory of some other repository." [cc-mkt-ref] A relative path would track `main`, as above.

  The ref could be the release tag. release-please's `json` updater replaces only the version inside the existing string, `payload.value.replace(VERSION_REGEX, version)` ([release-please] `src/updaters/generic-json.ts#L20-L56`), so `v0.2.0` becomes `v0.3.0` and the tag ref stays in step. The tag is the wrong target for another reason: `release-please-config.json` sets `"draft": true` and `"force-tag-creation": true`, so the tag exists from the release PR's merge, before the build, smoke-test and publish jobs of `.github/workflows/release.yml` (its header, L3-L4). A failed smoke test leaves a tag that never becomes a published release. A branch that the release workflow moves to each *published* tag avoids that. Claude Code's add command also takes `#<ref>` [cc-host], but OMP documents no such form.

## 6. How a plugin meets the existing pieces (question 5)

### 6.1 `ripple skill install`

`ripple skill install` writes `~/.claude/skills/ripple/SKILL.md` and `~/.agents/skills/ripple/SKILL.md` (ADR 0007).

- **Claude Code:** "A plugin skill and a skill at any of the locations above | Both load, because plugin skills are namespaced as `/plugin-name:skill-name`" [cc-skills]. The model sees two Ripple skills, `ripple` and `ripple:ripple`, possibly of different versions.
- **OMP:** plugin skills are not prefixed (section 2.4), so both copies are named `ripple`. Which one OMP loads was not settled (section 9).
- **Gemini CLI and Copilot CLI** (not chosen): a user skill wins over an extension or plugin skill of the same name ([gemini] `packages/core/src/skills/skillManager.ts#L52`; [ghdocs] `cli-plugin-reference.md#L408`).

So a harness with the plugin should not also get `ripple skill install`'s copy. Claude Code's skill folders can themselves be plugins: "add a `.claude-plugin/plugin.json` to a personal or project skill folder and Claude Code can load it as a plugin named `<name>@skills-dir` with its own agents, hooks, and MCP servers" [cc-skills]. That would let `ripple skill install` write a plugin matched to the binary, with no marketplace, for Claude Code only.

### 6.2 `ripple apply` (#54)

#54 proposes that `ripple apply` registers agents, writes each harness's MCP configuration with the agent's token, and installs the skill. With the plugin, the MCP entry and the skill come from the plugin, so for those harnesses `apply` would still register agents and still keep each agent's token in a file only its OS user can read (ADR 0016), but put no `ripple` server in the harness config: a user server `ripple` beside the plugin's `plugin:ripple:ripple` gives the model both sets of tools. What `apply` must add is the link from an agent to its session's `RIPPLE_TOKEN`, for example a launch line or an environment file per agent. That is #54's design to make.

### 6.3 The Herdr headers (ADR 0022)

The plugin's `.mcp.json` carries them as in ADR 0022: `"Ripple-Herdr-Pane": "${HERDR_PANE_ID:-}"` and `"Ripple-Herdr-Socket": "${HERDR_SOCKET_PATH:-}"`. Probed in Claude Code: they arrive as the value or as empty (section 7). OMP expands the same syntax (section 3.2). In Factory Droid and Pi the `:-` form does not work (sections 3.4, 3.8).

### 6.4 Waking Claude Code through its inbox (#106)

A plugin header can carry the session's own inbox socket: the probe sent `${CLAUDE_CODE_MESSAGING_SOCKET:-}` and received a socket path, because "Claude Code sets it in its own environment before it connects MCP servers" (section 7). The same probe received `${CLAUDE_CODE_MESSAGING_TOKEN:-}` as empty, and the docs say a script posting to the socket "can send `{"type":"auth","token":"<token>"}` as the first line of its connection, where `<token>` is the value of `CLAUDE_CODE_MESSAGING_TOKEN`" [cc-xs]. So a header gives the daemon where to post, as ADR 0022's headers do for Herdr, but not the session's token. Whether posting needs it depends on the platform and the inbound rules [cc-xs]. That is #106's design to make. A plugin hook is the other path: hooks receive `CLAUDE_CODE_MESSAGING_SOCKET` [cc-xs].

### 6.5 Hooks

A plugin can carry hooks in Claude Code (`hooks/hooks.json` [cc-components]), Codex, Gemini CLI, Copilot CLI, Cursor and goose; OMP runs only its own hook factories, not `hooks.json` (section 2.1).

- **A daemon check at session start** needs a command that says whether the daemon answers and whether this agent's token is valid. No `ripple` command acts as an agent (ADR 0013): `ripple` commands use the operator token. The command would read `RIPPLE_TOKEN` and call the daemon as that agent.
- **A nudge to call `wait`** when a turn ends with open questions needs the same agent-side command, asking for the agent's own open questions, and a `Stop` hook that can block the turn: Claude Code's `Stop`, Codex's `Stop` ("To keep Codex going, return: { "decision": "block", ... }" [codex-hooks]), Copilot's `agentStop`, Gemini's `AfterAgent`.
- Hooks are code that runs every session. Codex skips a plugin's hooks "until the user reviews and trusts the current hook definition" [codex-build], and its public directory excludes plugins that have hooks [codex-build].

Without hooks, the skill already tells the agent to call `agents` first and to wait for news (ADR 0008, ADR 0019).

## 7. Probe: Claude Code 2.1.345

The docs leave three deciding claims open: whether a reference to a variable named `RIPPLE_TOKEN` expands in a plugin's headers or is one of the "credential variables that read as empty" ([cc-mcp]), what a session shows when it is unset, and the names a plugin gives Ripple's server, tools and skill. This probe settles them. Two more claims were probed on the way: that two concurrent sessions with the same plugin act as two agents, and whether the session's own inbox socket can reach a header (#106).

**Versions.** Claude Code 2.1.345 (`claude --version`, and `claude_code_version` in the `init` event). Ripple 0.2.0, built from this branch with `bun run build`. macOS, 2026-12-11.

**Setup.** Every token and path below is a placeholder. `<scratch>` is a scratch folder outside the repository.

```sh
mkdir -m 700 <scratch>/data
dist/ripple serve --port 0 --data-dir <scratch>/data          # prints its port, <port>
(umask 077; RIPPLE_DATA_DIR=<scratch>/data RIPPLE_PORT=<port> dist/ripple agent add probe > <scratch>/probe.token)
(umask 077; RIPPLE_DATA_DIR=<scratch>/data RIPPLE_PORT=<port> dist/ripple agent add probe-two > <scratch>/probe-two.token)
```

The throwaway plugin `<scratch>/plugin`:
- `.claude-plugin/plugin.json`: `{"name": "ripple", "version": "0.2.0", "description": "…", "author": {"name": "probe"}}`;
- `skills/ripple/SKILL.md`: a copy of `skills/ripple/SKILL.md`;
- `.mcp.json`, with a second server `echo` that points at a local HTTP listener which records the shape of each request's headers (never a token value) and answers `401`:

```json
{
  "mcpServers": {
    "ripple": {
      "type": "http",
      "url": "http://127.0.0.1:${RIPPLE_PORT:-7475}/mcp",
      "headers": {
        "Authorization": "Bearer ${RIPPLE_TOKEN}",
        "Ripple-Herdr-Pane": "${HERDR_PANE_ID:-}",
        "Ripple-Herdr-Socket": "${HERDR_SOCKET_PATH:-}"
      }
    },
    "echo": {
      "type": "http",
      "url": "http://127.0.0.1:${PROBE_ECHO_PORT:-9}/mcp",
      "headers": { "…": "the same three headers" }
    }
  }
}
```

`claude plugin validate <scratch>/plugin` printed `✔ Validation passed`, listing:

```text
  ❯ mcpServers: echo http http://127.0.0.1:${PROBE_ECHO_PORT:-9}/mcp
  ❯ mcpServers: ripple http http://127.0.0.1:${RIPPLE_PORT:-7475}/mcp
  ❯ skills: ripple:ripple
```

It also listed the checks of Anthropic's plugin directory, which "do not change the result": a missing `README.md` and `LICENSE` (errors for a directory submission), and a missing icon and `privacyPolicyUrl` (warnings).

**Sessions.** Each from an empty scratch folder, with the minimal environment of `scripts/harness-environment.ts` (`PATH`, `HOME`, `LANG`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `TMPDIR`) plus the variables named:

```sh
env -i <minimal environment> RIPPLE_PORT=<port> PROBE_ECHO_PORT=<echo port> HERDR_PANE_ID=w1:p2 [RIPPLE_TOKEN=<token>] \
  claude -p "Reply with the single word OK." --plugin-dir <scratch>/plugin \
  --setting-sources project,local --output-format stream-json --verbose
```

**Outcomes**, only the lines about the probe plugin:

| | `RIPPLE_TOKEN` set | `RIPPLE_TOKEN` unset |
| --- | --- | --- |
| `init` `mcp_servers` | `{"name":"plugin:ripple:ripple","status":"connected","source":"plugin"}` | `{"name":"plugin:ripple:ripple","status":"failed","source":"plugin"}` |
| `init` `tools` | `mcp__plugin_ripple_ripple__acknowledge`, `…__agents`, `…__conversations`, `…__inbox`, `…__questions`, `…__read`, `…__reply`, `…__send`, `…__wait`, `…__withdraw` | none of the server's |
| `init` `skills` and `slash_commands` | `ripple:ripple` | `ripple:ripple` |
| `Authorization` the echo listener received | `Bearer rpl_<43 chars>` | `Bearer ${RIPPLE_TOKEN}`, the reference unexpanded |
| `Ripple-Herdr-Pane` / `Ripple-Herdr-Socket` received | `w1:p2` / empty | `w1:p2` / empty |
| Daemon log | nothing refused | `ripple: refused 401 /mcp token_invalid` |
| stderr of the session | nothing about the plugin | nothing about the plugin |

What it settles:
- **`${RIPPLE_TOKEN}` expands** in the headers of a plugin's `.mcp.json`: the name is not among the credential variables that Claude Code reads as empty toward a remote server. `${RIPPLE_PORT:-7475}` expands in the `url`, and `${HERDR_PANE_ID:-}` and `${HERDR_SOCKET_PATH:-}` expand to the value or to empty.
- **Unset, the reference is sent as text.** The daemon refuses `Bearer ${RIPPLE_TOKEN}` as `token_invalid`, and the session shows the server `failed`, with no tools and no OAuth prompt, which matches the docs: "If you configured `headers.Authorization` for the server and the server rejects that header, Claude Code reports the connection as failed instead of falling back to OAuth" ([cc-mcp]). The `echo` server, which answers `401` to every request, shows `failed` in both runs, never a sign-in state. The skill still loads, so the model sees the skill without the tools.
- **Names.** The server registers as `plugin:ripple:ripple`, its tools as `mcp__plugin_ripple_ripple__<tool>`, and the skill as `ripple:ripple`, as the docs say ([cc-mcp], [cc-skills]).

**Two agents at once.** With `probe` and `probe-two` registered, two sessions started at the same moment with the same `--plugin-dir`, each with its own `RIPPLE_TOKEN`, and the prompt "Call the agents tool of the ripple MCP server once, then reply with only the value of its field you." and `--allowedTools 'mcp__plugin_ripple_ripple__agents'`. They answered `probe` and `probe-two`. Each called `Skill`, then `ToolSearch`, then `mcp__plugin_ripple_ripple__agents`: the `--allowedTools` pattern must name the plugin form.

**The session's inbox socket (#106).** A second throwaway plugin sent `${CLAUDE_CODE_MESSAGING_SOCKET:-}` and `${CLAUDE_CODE_MESSAGING_TOKEN:-}` as headers to the echo listener, with neither variable in the starting environment. The first arrived as a 24-character path ending in `.sock`: Claude Code sets it in its own environment before it connects MCP servers. The second arrived empty. The `init` event of the same session carries `messaging_socket_path` as a string.

**Clean-up.** The daemon and the echo listener were stopped (the daemon exited 0), and the scratch data folder, both token files and every session output were deleted. No raw output was kept.

## 8. Probe: OMP 19.4.11 with the same plugin

OMP reads Claude Code marketplaces ([omp-market]), so it is in the first wave too, and its docs leave two deciding claims open: the names it gives the plugin's tools, and whether two sessions with different `RIPPLE_TOKEN` values act as two agents while its per-user daemon hosts the MCP connections ([omp-mcp]).

**Versions.** OMP 19.4.11, the isolated install under the operator's harness folder, with its own `HOME`. Ripple 0.2.0 as above, on a fresh scratch data folder with `probe` and `probe-two` registered.

**Setup.** A local marketplace `<scratch>/market` with `.claude-plugin/marketplace.json` listing `{"name": "ripple", "source": "./plugins/ripple"}`, and the plugin of section 7 without its `echo` server. `claude plugin validate <scratch>/market` passed (with the warnings of section 7).

```sh
cd <scratch>/proj
HOME=<omp home> omp plugin marketplace add <scratch>/market      # ✓ Added marketplace
HOME=<omp home> omp plugin install ripple@ripple-probe --scope project   # ✓ Installed ripple from ripple-probe (0.2.0)
env -i <minimal environment> HOME=<omp home> RIPPLE_PORT=<port> [RIPPLE_TOKEN=<token>] omp render-system
```

`omp render-system` prints the system prompt a new session would send, MCP tools included, without calling a model.

**Outcomes:**

| | `RIPPLE_TOKEN` set | `RIPPLE_TOKEN` unset |
| --- | --- | --- |
| Tools | `mcp__ripple_ripple_acknowledge`, `…_agents`, `…_conversations`, `…_inbox`, `…_questions`, `…_read`, `…_reply`, `…_send`, `…_wait`, `…_withdraw` | none of the server's |
| Server section | `### ripple:ripple`, followed by the first lines of the daemon's server instructions | absent |
| Skills | `- ripple: Ripple is a shared inbox …`, from the plugin (the isolated `HOME` holds no other copy) | the same |
| Daemon log | nothing refused | `ripple: refused 401 /mcp token_invalid` |

**Two agents at once.** Two `omp -p --no-session "Call the agents tool of the ripple MCP server once, then reply with only the value of its field you."` started together, each with its own `RIPPLE_TOKEN`, printed `probe` and `probe-two`.

**Clean-up.** `omp plugin uninstall ripple@ripple-probe --scope project` and `omp plugin marketplace remove ripple-probe` (after which `omp plugin marketplace list` printed `No marketplaces configured`), the daemon stopped, and the scratch data, tokens and outputs deleted.

## 9. Unverified

- **Claude Code:**
  - a plugin whose root is the skill folder (`SKILL.md`, `.claude-plugin/plugin.json` and `.mcp.json` side by side) was not probed; the probes used `skills/ripple/SKILL.md` inside the plugin;
  - a `git-subdir` plugin source with a `ref` was not probed; the probes loaded the plugin from a local folder or a local marketplace;
  - which of the two Ripple skills (`ripple` and `ripple:ripple`) the model picks when both are installed;
  - an install from a private GitHub repository was not run.
- **OMP:**
  - which `ripple` skill loads when `~/.agents/skills/ripple` and the plugin's `ripple` both exist;
  - that `${VAR}` headers resolve in each session's process rather than in the daemon. The probe shows the outcome (two agents), not the mechanism;
  - private marketplace repositories through SSH or a credential helper. The docs accept SSH URLs; that credentials then work relies on system git.
- **OpenCode:** that it does not read Claude Code plugins is a negative search result; the per-worktree `{file:...}` token on the shared service is inference, not tested; which npm package ships OpenCode 2.x was not checked.
- **Codex CLI:** that Claude's `headers` key is ignored in a plugin `.mcp.json` is inferred from serde defaults; that sessions sharing the background daemon share one `RIPPLE_TOKEN` is inferred; the exact tool names of a plugin server were not run; whether one `.mcp.json` could carry both Claude's `headers` and Codex's `bearer_token_env_var` and `env_http_headers` without Claude Code refusing the extra keys was not checked.
- **Gemini CLI:** that an exported `RIPPLE_TOKEN` reaches the header is traced through three code paths and not run; what a `401` does when the server also sends `www-authenticate`.
- **Copilot CLI:** whether a legacy (Claude-format) plugin's `.mcp.json` gets `${VAR}` expansion in remote headers; what an unset `${VAR}` or an empty `${VAR:-}` sends; whether it honours `userConfig`; whether a `401` on a header-authenticated server starts OAuth by itself. The CLI is closed source.
- **Cursor:** what an unset `${env:NAME}` sends; whether `${env:NAME}` works inside a plugin's `mcp.json`; whether the editor or `cursor-agent` loads `.claude-plugin` under "Include Third-Party Plugins, Skills, and Other Configs"; what a `401` without OAuth metadata does; whether two sessions can resolve different tokens.
- **Grok Build TUI:** its version.
- **goose:** that a plugin with an HTTP-only `.mcp.json` fails to install is inferred from the serde struct; whether desktop sessions share one environment.
- **Factory Droid:** what `${NAME:-}` does; whether plugin MCP servers are prefixed; private GitHub repositories as marketplace sources.
- **Qwen Code:** whether MCP servers from converted Claude plugins are prefixed.
- **Pi:** that package dependencies run npm lifecycle scripts, that private git repositories work through the user's credentials, that `pi install` packages never auto-update, and that a `401` on a header-authenticated server is a plain failure: each inferred from the source, not stated.

## Sources (all read 2026-12-11)

Claude Code docs, fetched as Markdown; Claude Code 2.1.345 was the installed version:

- [cc-plugins]: <https://code.claude.com/docs/en/plugins/overview>
- [cc-manifest]: <https://code.claude.com/docs/en/plugins/manifest-reference>
- [cc-components]: <https://code.claude.com/docs/en/plugins/components>
- [cc-loading]: <https://code.claude.com/docs/en/plugins/loading>
- [cc-mkt-ref]: <https://code.claude.com/docs/en/plugins/marketplace-reference>
- [cc-host]: <https://code.claude.com/docs/en/plugins/host-marketplace>
- [cc-publish]: <https://code.claude.com/docs/en/plugins/publish>
- [cc-mcp]: <https://code.claude.com/docs/en/mcp>
- [cc-skills]: <https://code.claude.com/docs/en/skills>
- [cc-xs]: <https://code.claude.com/docs/en/cross-session-messaging>

Repositories, each at a pinned commit; a citation `[prefix] <path>#L<n>` is the file at that commit:

- [omp]: <https://github.com/can1357/oh-my-pi/blob/90af7f9f98e59547a8b1855a32982c2ef8c698cd/>. [omp-market] is its `docs/marketplace.md`, [omp-mcp] its `docs/mcp-config.md`. Release: <https://github.com/can1357/oh-my-pi/releases/tag/v19.5.0>
- [oc]: <https://github.com/anomalyco/opencode/blob/2e32fd96c02803ccbd13ab05908eff3fc628ccbe/>. Release: <https://github.com/anomalyco/opencode/releases/tag/v2.5.1>
- [pi]: <https://github.com/earendil-works/pi/blob/7b3466d13856a59510d5c52c7138e1214b6a4f29/>. Release: <https://github.com/earendil-works/pi/releases/tag/v1.9.1>
- [codex]: <https://github.com/openai/codex/blob/007add6ac622679272a4a414bee8ff1bc661b20f/>. Release: rust-v0.177.1
- [gemini]: <https://github.com/google-gemini/gemini-cli/blob/3b93d2adadb078e516eb71c51b97d5150ff05c15/>. Release: v0.73.0
- [ghdocs]: <https://github.com/github/docs/blob/670f79d1998c3d8f0ad13a6c890e88ad0a85e68b/>, Copilot CLI's docs
- [copilot-cli]: <https://github.com/github/copilot-cli/blob/10bd9d3b484fb6b27ebe403952f59c9510c288c2/>, for `changelog.md` (top entry 1.0.124)
- [goose]: <https://github.com/aaif-goose/goose/blob/24f442d486b0d574f5dc5220d6eac1765166a184/>. [goose-plugins] is its `documentation/docs/guides/context-engineering/plugins.md`. Release: v1.63.0
- [qwen]: <https://github.com/QwenLM/qwen-code/blob/6467eef0e0bbc420cb840c2780055c82b5742068/>. [qwen-ext] is its `docs/users/extension/introduction.md`. Release: v0.29.9
- [herdr]: <https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/> (tag v0.9.5)

Docs of closed-source harnesses, fetched as Markdown; the pages state no version:

- [codex-plugins]: <https://learn.chatgpt.com/docs/plugins.md> (redirected from `developers.openai.com/codex/plugins.md`)
- [codex-build]: <https://developers.openai.com/plugins/build/plugins.md>
- [codex-mcp]: <https://learn.chatgpt.com/docs/extend/mcp.md?surface=cli>
- [codex-hooks]: <https://learn.chatgpt.com/docs/hooks.md>
- [cursor-plugins]: <https://docs.grok.com/build/agents-window/plugins.md> (served for `cursor.com/docs/plugins.md`)
- [cursor-ref]: <https://docs.grok.com/build/agents-window/reference/plugins.md>
- [cursor-mcp]: <https://docs.grok.com/build/agents-window/mcp.md>
- [cursor-skills]: <https://docs.grok.com/build/agents-window/skills.md>
- [cursor-security]: <https://docs.grok.com/build/agents-window/help/security-and-privacy/marketplace-security.md>
- [grok-skills]: <https://docs.grok.com/build/features/skills-plugins-marketplaces.md>
- [grok-mcp]: <https://docs.grok.com/build/features/mcp-servers.md>
- [factory-plugins]: <https://docs.factory.com/harness/plugins.md>
- [factory-mcp]: <https://docs.factory.com/harness/mcp.md>
- Amp <https://ampcode.com/manual.md>, Kiro <https://kiro.dev/llms.txt>, Warp <https://docs.warp.dev/llms.txt>, Zed <https://zed.dev/docs/llms.txt>: checked for plugin-format mentions only. GitHub code search for `claude-plugin` in `charmbracelet/crush`, `Kilo-Org/kilocode`, `cline/cline`, `RooCodeInc/Roo-Code`, `zed-industries/zed`, Amp's repository and `kirodotdev/Kiro` returned no hits; the one hit in `warpdotdev/warp` (`specs/REMOTE-1218/TECH.md` at `efb589213e4d6460d021e4cc4265737a9ef23fb2`) shows Warp authoring a Claude Code plugin, not reading the format.

Ripple's issues: #97 (the 1.0 epic, whose list of harnesses to verify is Claude Code, OpenCode and OMP), #54, #72 and #106.

release-please:

- [release-please]: <https://github.com/googleapis/release-please/blob/2768360c56c9ed25f74e0d25f6953f607043f5f9/> (tag v17.12.0)

Ripple's own files, at the commit this note lands on: `release-please-config.json`, `scripts/check-version-lines.ts`, `scripts/version-lines.ts`, `.github/workflows/release.yml`, `skills/ripple/SKILL.md`, and ADRs 0002, 0007, 0013, 0016, 0019 and 0022.
