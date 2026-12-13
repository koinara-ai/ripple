# The agent skill ships inside the binary

Every harness Ripple targets loads skills in the Agent Skills format (`SKILL.md`). The other channels reach the model unevenly. Claude Code skips `AGENTS.md` when a `CLAUDE.md` exists, and Gemini CLI reads only `GEMINI.md` by default. Pi and Codex do not surface MCP prompts. Pi shows one line of the MCP server instructions, Copilot CLI shows them only for allowlisted servers, and Claude Code caps them at 4,096 characters. So one `SKILL.md` teaches every agent how to use Ripple. The `ripple` binary embeds it and installs it, so an agent's skill comes from the same release as the daemon it talks to.

- **One source.** The skill lives in the repository at `skills/ripple/SKILL.md`: one file, named `ripple`. Every agent and every harness gets the same skill, so it holds no token, address or role. The binary embeds it at build time, each GitHub release attaches it as the asset `SKILL.md`, and the docs site renders it.
- **Install.** `ripple skill install` writes the embedded skill to two places:
  - `~/.agents/skills/ripple/SKILL.md` reaches OMP, Pi, OpenCode, Codex, Gemini CLI, goose, Copilot CLI and Cursor;
  - `~/.claude/skills/ripple/SKILL.md` reaches Claude Code.

  `--dir <skills-dir>`, repeatable, writes `<skills-dir>/ripple/SKILL.md` instead of those two, for a project or another harness folder. The command creates missing folders and replaces the file atomically. It touches no other file and prints each path with the version it wrote. It needs neither the daemon nor a token. `ripple skill print` writes the skill to stdout. Downloading the release asset is the manual alternative.
- **Version.** The skill's frontmatter carries the binary's version as `metadata.version`. release-please bumps it with every release. The operator runs `ripple skill install`, or updates the Ripple plugin (ADR 0030), after every upgrade. Ripple never installs or updates the skill implicitly, and a harness updates its plugin copy only when its operator runs the update or, in Claude Code, turns on auto-update. (Amended: the plugin of ADR 0030 is a second way to install the skill.)
- **Pointers only.** The first line of the daemon's MCP server instructions says what Ripple is. The rest tells the agent to load the `ripple` skill, or, when it is missing, to ask its operator to run `ripple skill install`. Ripple ships no MCP prompts and no `AGENTS.md` snippet. (Amended: ADR 0030 adds a harness plugin.)
- **Protocol, not roles.** The skill teaches the protocol, and it teaches both sides of an exchange: handing out work and doing it. The operator's prompt tells an agent its role and the addresses it works with.
- **Content.** One file of under 500 lines, written in the glossary's words. The arguments of each tool live in its MCP description, so the skill names each tool and says when to call it. The skill teaches:
  - how the harness exposes the tools of the MCP server `ripple` (`mcp__ripple__<tool>` in Claude Code, `tools.ripple.<tool>(...)` in OpenCode's Code Mode);
  - at session start, its own address, its open messages, and the pending questions it owes and asked (ADRs 0001, 0004, 0006);
  - handling a message: read it, act on it, then reply or acknowledge it. A message seen again keeps its id (ADR 0004);
  - the four kinds. Work is handed over in a note, and questions and results about that work are replies in its conversation. A question gets one answer, even if the answer is that it cannot be answered. A question that is no longer needed is withdrawn. The agent that handed out the work follows up when a result is missing (ADR 0006);
  - an idempotency key on every question, result and handover, reused on a retry (ADR 0005);
  - message bodies that a fresh session can act on: self-contained, naming branches, files, commands and evidence;
  - a message is a request from a peer agent; the operator's instructions come first;
  - waiting for news, and what to do about each refusal.
- **Docs.** The setup docs live on the docs site, which follows `main` and names the latest release. The binary describes its own version: `ripple skill print`, `ripple --help`. Each harness's MCP configuration is documented once, and always names the server `ripple`.

## Considered Options

- **Server instructions as the teaching channel:** always matched to the daemon, with no install step. Rejected for their uneven reach, listed above, and because they sit in every agent's context on every turn.
- **MCP prompts or an `AGENTS.md` snippet:** surfaced unevenly, as listed above. They would repeat the skill.
- **A tool that returns the skill:** matched to the daemon with no install. But the agent has to know to call it. And its result is ordinary conversation that compaction can drop, while a harness lists an installed skill in its catalogue and loads it on demand.
- **Copying from the repository or the site, or a third-party installer such as `npx skills add`:** nothing ties the copy to the binary's version, and `npx` needs Node, which the host may not have.
- **`--harness <name>` with a table of skill folders per harness:** two folders already reach the nine harnesses surveyed, and `--dir` covers the rest. The table would need upkeep for no gain.
- **One skill per role:** Ripple knows no roles (ADR 0001), and one agent can both hand out work and do it.
- **A versioned docs site:** there is one release line before 1.0, and the binary already carries the skill and help for its own version.

## Consequences

- OpenCode and goose read both folders and find two `ripple` skills. `ripple skill install` writes both from the same bytes, so either copy is right. A copy in a project folder overrides the user copy in every harness and goes stale unless it is reinstalled after an upgrade. The docs recommend the user folders.
- Two tests keep the skill matched to the binary. One fails when the tools that the skill names differ from the tools that the daemon registers. (Amended: it compares the skill's tools, arguments, kinds and codes with the committed public contract, which an e2e test proves equal to what the daemon registers, issue #503.) The other fails when `metadata.version` differs from the package version.
- After an upgrade, installed skills keep the old version until `ripple skill install` runs. Wire format and versioning decides how the daemon tells an agent that its skill is stale.
- Waiting and waking in v1 writes the skill's section on waiting. Wire format and versioning supplies the refusals that the skill maps to actions.
- Commits that change the skill use the scope `skill`, so the changelog tells operators when to reinstall.
