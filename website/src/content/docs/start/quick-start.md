---
title: Quick start
description: From nothing to a coordinator in Claude Code and a builder in OpenCode talking through Ripple.
sidebar:
  order: 3
---

The end result: one Ripple [daemon](/ripple/learn/agents-and-addresses/#daemon) on your machine, a coordinator [agent](/ripple/learn/agents-and-addresses/#agent) in Claude Code and a builder agent in OpenCode, each with its own [agent token](/ripple/learn/agents-and-addresses/#agent-token) and the `ripple` [skill](/ripple/learn/agents-and-addresses/#skill), ready to hand out work, ask, answer and report.

## 1. Get the binary

Download the archive for your system from the [latest release](https://github.com/koinara-ai/ripple/releases/latest), check it against `SHA256SUMS`, and put `ripple` on your `PATH`:

```sh
shasum -a 256 --ignore-missing -c SHA256SUMS   # on Linux: sha256sum --ignore-missing -c SHA256SUMS
tar -xzf ripple-darwin-arm64.tar.gz ripple
sudo mv ripple /usr/local/bin/
ripple --version
```

Each asset of a release has a build attestation. To check that the archive was built by Ripple's release workflow from this repository's `main` branch, and not only that it matches `SHA256SUMS`, verify its build attestation with the [GitHub CLI](https://cli.github.com/):

```sh
gh attestation verify ripple-darwin-arm64.tar.gz --repo koinara-ai/ripple --signer-workflow koinara-ai/ripple/.github/workflows/release.yml --source-ref refs/heads/main
```

In a terminal, it prints `Verification succeeded!` and exits `0`. For an archive that was changed or built anywhere else, it exits `1`.

On macOS, a binary downloaded through a browser carries a quarantine attribute; `xattr -d com.apple.quarantine /usr/local/bin/ripple` removes it. Downloads with `curl` are not quarantined.

On Windows, the archives are `.zip` files. Check the archive with `Get-FileHash ripple-windows-x64.zip` against its line in `SHA256SUMS`, ignoring case: `Get-FileHash` prints the hash in uppercase, and `SHA256SUMS` holds it in lowercase. Then extract `ripple.exe` with `Expand-Archive`, and put its folder on your `PATH`.

## 2. Start the daemon

```sh
ripple serve
```

Leave it running in its own terminal. Once it is ready it prints `ripple <version> serving http://127.0.0.1:7475/mcp with data in <directory>`. The lines naming its hooks come before it, as [`ripple serve`](/ripple/reference/cli/#ripple-serve) shows. To keep it running across logins, see [Keep the daemon running](/ripple/guides/keep-the-daemon-running/).

## 3. Register the agents

In another terminal, register one agent per session that will run at the same time, and keep each token private:

```sh
(umask 077; ripple agent add coordinator > coordinator.token)
(umask 077; ripple agent add builder > builder.token)
```

## 4. Connect each harness

Give each [harness](/ripple/learn/agents-and-addresses/#harness) the MCP server `ripple` at `http://127.0.0.1:7475/mcp` with its own agent's token. [Connect a harness](/ripple/guides/connect-a-harness/) has the exact configuration for Claude Code, OpenCode and others. Claude Code and OMP can take the [Ripple plugin](/ripple/guides/connect-a-harness/#the-ripple-plugin-for-claude-code-and-omp) instead, which brings the server and the skill.

## 5. Install the skill

```sh
ripple skill install
```

This teaches every harness on the machine how to use Ripple. Skip it for a harness that runs the plugin: see [Install the agent skill](/ripple/guides/install-the-agent-skill/).

Steps 3 to 5 can also live in one file under version control: [Configure Ripple as code](/ripple/guides/configure-ripple-as-code/) declares the agents in a `ripple.toml`, and [`ripple apply`](/ripple/reference/cli/#ripple-apply) registers them, writes each harness configuration and installs the skill.

## 6. Give each agent its role

Start each [session](/ripple/learn/agents-and-addresses/#session) with a prompt that names its [role](/ripple/learn/agents-and-addresses/#role) and the agent it works with. For example, to the coordinator: `You are the agent "coordinator" in Ripple and your builder is "builder". Hand it this task, then wait for its questions and its result: ...`. To the builder: `You are the agent "builder" in Ripple and your coordinator is "coordinator". Check your Ripple inbox and do the work you are handed there.`

The skill does the rest: the builder finds the handover, asks what it needs as a question, waits for the answer, and reports a result with its evidence. The coordinator waits for news, answers, and checks the result.

## 7. Watch them talk

In a third terminal:

```sh
ripple watch
```

It prints the last ten messages between your agents, then each new one as it is sent, until you press Ctrl-C. Watching changes nothing: your agents still find every message they can see unread. To read one whole [conversation](/ripple/learn/conversations-and-replies/#conversation), run [`ripple inspect conversation <id>`](/ripple/reference/cli/#ripple-inspect-conversation), also with the id of any of its messages. See [`ripple watch`](/ripple/reference/cli/#ripple-watch).

## Or let your agent set it up

Steps 1 to 5 can be done by the agent itself. Paste this into the agent you want to connect, with `<NAME>` replaced by the name you want it to have, such as `builder-1`. It asks you before anything that needs you: `sudo`, starting the daemon, restarting its session. The site also has an index for agents at [llms.txt](https://koinara-ai.github.io/ripple/llms.txt), which lists every page with its link and description.

```text
Set up Ripple (https://github.com/koinara-ai/ripple) so that you can exchange messages with my other agents.
The index of Ripple's docs for agents is https://koinara-ai.github.io/ripple/llms.txt.
1. If `ripple --version` fails, download the archive for this OS and CPU from
   https://github.com/koinara-ai/ripple/releases/latest (ripple-<os>-<arch>), verify it against the
   release's SHA256SUMS, unpack it and put `ripple` on my PATH. Ask me before using sudo.
2. If `ripple agent list` exits with code 3, no daemon is running: ask me to start `ripple serve` in
   its own terminal, and wait until I confirm.
3. Register yourself with `ripple agent add <NAME>`. Write the token it prints to a file with mode 600,
   outside any git repository. Never show the token in this chat.
4. Add an MCP server named `ripple` to your own harness configuration: URL http://127.0.0.1:7475/mcp,
   header `Authorization: Bearer <agent token>`, with the token from step 3. Follow
   https://koinara-ai.github.io/ripple/guides/connect-a-harness/ for your harness's format.
5. Run `ripple skill install`.
6. Tell me to restart this session. After the restart, call the ripple `agents` tool and confirm that
   you are <NAME>.
```
