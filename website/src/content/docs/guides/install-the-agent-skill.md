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

It writes the skill embedded in your binary to two folders, and prints each path with the version it wrote:

| Folder | Read by |
| --- | --- |
| `~/.agents/skills/ripple/SKILL.md` | OpenCode, OMP, Pi, Codex, Gemini CLI, goose, Copilot CLI, Cursor |
| `~/.claude/skills/ripple/SKILL.md` | Claude Code |

It needs no daemon and no token, and it touches no other file.

## Install it for one project

```sh
ripple skill install --dir .claude/skills --dir .agents/skills
```

[`--dir`](/ripple/reference/cli/#ripple-skill-install) replaces the two default folders, and you can repeat it. A project copy overrides the user copy and goes stale after an upgrade, so prefer the user folders unless a project needs its own.

## After every upgrade

Run [`ripple skill install`](/ripple/reference/cli/#ripple-skill-install) again. The skill states the version it was written for, and an agent compares it with the daemon's version at the start of each session: when they differ, the agent asks you to reinstall.

Since 0.3.0. With a `ripple.toml`, list the folders in its [`[skill]`](/ripple/reference/configuration-file/#skill) table instead: [`ripple apply`](/ripple/reference/cli/#ripple-apply) installs the skill wherever its copy differs from your binary's, so applying after an upgrade reinstalls it. See [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/).

## See the skill

[`ripple skill print`](/ripple/reference/cli/#ripple-skill-print) writes the skill of your binary to stdout. The [Agent skill](/ripple/reference/agent-skill/) page shows the copy on `main`.
