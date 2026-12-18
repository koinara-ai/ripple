---
title: Install the agent skill
description: Give your agents the ripple skill, the one file that teaches them to use Ripple's tools.
sidebar:
  order: 2
---

The end result: every harness on this machine finds the `ripple` [skill](/ripple/learn/agents-and-addresses/#skill), matched to your `ripple` binary.

## Install it for every harness

```sh
ripple skill install
```

It writes the skill embedded in your binary to two folders, and prints each path with the version it wrote. Skip it for Claude Code and OMP when they run the [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp), as the next section says.

| Folder | Read by |
| --- | --- |
| `~/.agents/skills/ripple/SKILL.md` | OpenCode, OMP, Pi, Codex, Gemini CLI, goose, Copilot CLI, Cursor |
| `~/.claude/skills/ripple/SKILL.md` | Claude Code |

It needs no daemon and no token, and it touches no other file.

## Skip the copy where the plugin runs

Claude Code and OMP get the skill from the Ripple plugin. A copy in a folder they read is a second copy of it: OMP lists `~/.agents/skills/ripple/` as `agents/ripple`, beside the plugin's `ripple`.

- On a machine where only Claude Code and OMP run, with the plugin, run no [`ripple skill install`](/ripple/reference/cli/#ripple-skill-install). Delete `~/.claude/skills/ripple/`, `~/.agents/skills/ripple/` and any project's `.agents/skills/ripple/` if an earlier install wrote them.
- If OpenCode or another harness from the table above also runs there, keep `~/.agents/skills/ripple/`: it serves them, and OMP then lists that copy as well.

## Install it for one project

```sh
ripple skill install --dir .claude/skills --dir .agents/skills
```

[`--dir`](/ripple/reference/cli/#--dir) replaces the two default folders, and you can repeat it. [`ripple skill install --dir ~/.agents/skills`](/ripple/reference/cli/#ripple-skill-install) writes that one folder and leaves `~/.claude/skills/` alone. A project copy overrides the user copy and goes stale after an upgrade, so prefer the user folders unless a project needs its own.

## After every upgrade

Run [`ripple skill install`](/ripple/reference/cli/#ripple-skill-install) again. The skill states the version it was written for, and an agent compares it with the daemon's version at the start of each session: when they differ, the agent asks you to reinstall. For the whole upgrade, see [Upgrade Ripple](/ripple/guides/upgrade-ripple/).

A harness with the plugin takes its skill from the plugin instead: update the plugin as [Connect a harness](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp) says.

With a `ripple.toml`, list the folders in its [`[skill]`](/ripple/reference/configuration-file/#skill) table instead: [`ripple apply`](/ripple/reference/cli/#ripple-apply) installs the skill wherever its copy differs from your binary's, so applying after an upgrade reinstalls it. See [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/).

## See the skill

[`ripple skill print`](/ripple/reference/cli/#ripple-skill-print) writes the skill of your binary to stdout. The [Agent skill](/ripple/reference/agent-skill/) page shows the copy on `main`.
