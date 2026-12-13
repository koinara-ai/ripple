---
title: Configuration as code
description: How an operator declares a daemon's settings, its agents and the skill in one file, and how Ripple brings the daemon and every harness in line with it.
sidebar:
  order: 8
---

Since 0.3.0.

## A setup you can repeat

An operator who sets up a coordinator and three builders runs [`ripple agent add`](/ripple/reference/cli/#ripple-agent-add) four times, pastes four tokens into four harness files, and installs the skill. On a second machine, or after adding a fifth agent, they do it all again by hand, and nothing records what the setup should be.

### Configuration file

A **Configuration file**, `ripple.toml`, is the file in which the operator declares a [daemon](/ripple/learn/agents-and-addresses/#daemon)'s settings, its [agents](/ripple/learn/agents-and-addresses/#agent) with the [harness](/ripple/learn/agents-and-addresses/#harness) and harness configuration of each, where the [skill](/ripple/learn/agents-and-addresses/#skill) is installed, and since 0.7.0 the [hooks](/ripple/reference/configuration-file/#hook) that check messages, which [`ripple serve --config`](/ripple/reference/cli/#ripple-serve) runs. It never holds an agent token, so it can be kept in version control:

```toml
version = 1

[[agent]]
name = "coordinator"
harness = "claude-code"
mcp_config = ".ripple/coordinator.mcp.json"

[skill]
install = ["user"]
```

[`ripple config check`](/ripple/reference/cli/#ripple-config-check) checks it without a daemon. The [Configuration file](/ripple/reference/configuration-file/) reference lists every key.

### Harness configuration

A **Harness configuration** is the file a harness reads its MCP servers from, such as the file given to `claude --mcp-config` or a project's `opencode.json`. For Ripple it holds the daemon's address and one agent's [agent token](/ripple/learn/agents-and-addresses/#agent-token), so it is private to its user and stays out of version control, unless a `headersHelper` supplies the token: see [One token per session, from a helper](/ripple/guides/connect-a-harness/#one-token-per-session-from-a-helper). Since 0.7.0, the harness configuration of a [`plugin`](/ripple/reference/configuration-file/#harness) agent is a token file instead: it holds the agent's token alone, which its session reads as `RIPPLE_TOKEN` from the [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp). The configuration file names it with [`mcp_config`](/ripple/reference/configuration-file/#mcp_config), and [`ripple apply`](/ripple/reference/cli/#ripple-apply) writes it.

## Bringing the daemon in line

### Apply

To **Apply** a configuration file is to bring a daemon's agents, their harness configurations and the installed skill in line with it. [`ripple apply`](/ripple/reference/cli/#ripple-apply) registers each agent the daemon does not know, writes its harness configuration with its new token, and installs the skill where its copy differs. Applying again changes nothing:

```text
Nothing to change.
```

So the same file sets up another machine the same way, and a change to the setup is an edit to the file, reviewed like any other.

Since 0.7.0, the file declares no [contacts](/ripple/learn/agents-and-addresses/#contact), and `ripple apply` never sets or clears them: after applying a hierarchy, set its contacts with [`ripple agent contacts set`](/ripple/reference/cli/#ripple-agent-contacts-set).

### Plan

A **Plan** is the changes that applying would make, worked out before any of them is made. [`ripple apply`](/ripple/reference/cli/#ripple-apply) checks the whole plan first and refuses it whole, changing nothing, when one step cannot be done. [`ripple apply --dry-run`](/ripple/reference/cli/#--dry-run) prints the plan and stops there:

```text
register coordinator and write its configuration to /home/ada/team/.ripple/coordinator.mcp.json
install the ripple skill <version> at /home/ada/.agents/skills/ripple/SKILL.md
```

### Drift

**Drift** is an agent that is active at the daemon but that the configuration file does not declare, such as one registered by hand or deleted from the file. [`ripple apply`](/ripple/reference/cli/#ripple-apply) never removes it on its own. It reports each one, and removes them only with [`--prune`](/ripple/reference/cli/#--prune):

```text
builder-old is active on the daemon but not declared in ripple.toml: ripple apply --prune removes it.
```

## Next

[Configure Ripple as code](/ripple/guides/configure-ripple-as-code/) walks through a whole setup, and [Connect a harness](/ripple/guides/connect-a-harness/) gives each harness's configuration by hand.
