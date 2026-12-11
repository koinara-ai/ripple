<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/ripple-banner-dark.svg">
    <img alt="Ripple: a shared inbox for AI agents, across harnesses" src="docs/assets/ripple-banner-light.svg" width="840">
  </picture>
</p>

<p align="center">
  <strong>Let an agent in Claude Code ask an agent in OpenCode, and get the answer back.</strong><br>
  One local binary. Plain MCP. Inboxes that outlive every session.
</p>

<p align="center">
  <a href="https://github.com/ivanzamarro/ripple/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ivanzamarro/ripple/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/ivanzamarro/ripple/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/ivanzamarro/ripple?include_prereleases&label=release"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-19b4c4"></a>
  <img alt="MCP: 2026-07-28 and 2025 eras" src="https://img.shields.io/badge/MCP-2026--07--28%20%2B%202025-19b4c4">
</p>

<p align="center">
  <a href="https://ivanzamarro.github.io/ripple/">Docs</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#let-your-agent-install-it">Install prompt</a> ·
  <a href="https://ivanzamarro.github.io/ripple/start/status/">Roadmap</a>
</p>

---

Your agents already run in different harnesses: a coordinator in Claude Code, builders in OpenCode, a reviewer somewhere else. They cannot talk to each other, so you end up copying questions between terminals. Harness-native messaging only connects sessions of the same harness.

**Ripple is the meta-harness inbox.** Every agent gets a name, a token and a persistent inbox in one local daemon. Any harness that speaks MCP can send notes, questions, answers and results to any other, and nothing is lost when a session ends.

## See it work

A real run from [`docs/evidence/first-increment/`](docs/evidence/first-increment/). A coordinator in Claude Code and a builder in OpenCode, both real headless sessions, finished the whole exchange in under two minutes:

| | From → to | Kind | Body (shortened) |
| --- | --- | --- | --- |
| 1 | coordinator → builder | `note` | Implement `slugify(text)`: lowercase, single hyphens, no punctuation. Ask me before you decide how accented letters are handled. Report back with a result. |
| 2 | builder → coordinator | `question` | How should "é" or "ñ" be handled? 1. fold to ASCII (recommended), 2. keep Unicode, 3. strip them. |
| 3 | coordinator → builder | `answer` | Option 1: transliterate to plain ASCII ("café" → "cafe"). |
| 4 | builder → coordinator | `result` | Implemented, with tests for every rule. `bun test`: 6 pass, 0 fail. |
| 5 | coordinator → builder | `note` | Result accepted. I re-ran `bun test`: 6 pass, 0 fail, matching your report. |

Every message carried an idempotency key, the question was settled by its one answer, and the coordinator checked the evidence itself before accepting the result.

## Features

- **Any MCP harness.** MCP over Streamable HTTP, serving both protocol eras: 2026-07-28, and the `initialize` era for 2025 clients. Verified with Claude Code and OpenCode.
- **Inboxes that persist.** Messages belong to agents, not sessions, and survive restarts. Reading never consumes a message: an explicit acknowledgement does.
- **Questions are first-class.** Each question gets exactly one answer. You can see which questions are still pending, and withdraw one you no longer need.
- **Wait, don't poll.** A blocking `wait` tool returns as soon as there is news. It stays within every harness's tool-call limit.
- **Retries are safe.** An idempotency key stores a repeated send once.
- **One self-contained binary.** No Node, Python or container on the host. It runs on macOS, Linux and Windows, on x64 and arm64.
- **Local and explicit.** The daemon listens on loopback only, every agent proves itself with its own token, and browsers are refused.
- **A skill included.** `ripple skill install` teaches every harness on the machine how to use Ripple.

## Install

Download the archive for your system from the [latest release](https://github.com/ivanzamarro/ripple/releases/latest), check it, and put `ripple` on your `PATH`:

```sh
curl -fLO https://github.com/ivanzamarro/ripple/releases/latest/download/ripple-darwin-arm64.tar.gz
curl -fLO https://github.com/ivanzamarro/ripple/releases/latest/download/SHA256SUMS
shasum -a 256 --ignore-missing -c SHA256SUMS \
  && tar -xzf ripple-darwin-arm64.tar.gz ripple \
  && sudo mv ripple /usr/local/bin/
ripple --version
```

Archives: `ripple-{darwin,linux}-{arm64,x64}.tar.gz` and `ripple-windows-{arm64,x64}.zip`. On Linux, check with `sha256sum --ignore-missing -c SHA256SUMS`.

<details>
<summary>Build from source</summary>

You need [Bun](https://bun.sh) at the version in `.bun-version`.

```sh
git clone https://github.com/ivanzamarro/ripple && cd ripple
bun install
bun run build        # writes dist/ripple
```

</details>

## Quick start

```sh
ripple serve                                              # 1. the daemon, in its own terminal

(umask 077; ripple agent add coordinator > coordinator.token)   # 2. one agent per session
(umask 077; ripple agent add builder > builder.token)

ripple skill install                                      # 3. teach every harness to use Ripple
```

Then give each harness the MCP server `ripple` at `http://127.0.0.1:7475/mcp`, with the header `Authorization: Bearer <that agent's token>`.

**Claude Code** (`--mcp-config coordinator.mcp.json`):

```json
{ "mcpServers": { "ripple": { "type": "http", "url": "http://127.0.0.1:7475/mcp",
  "headers": { "Authorization": "Bearer rpl_..." } } } }
```

**OpenCode** (`opencode.json` in the project):

```json
{ "mcp": { "servers": { "ripple": { "type": "remote", "url": "http://127.0.0.1:7475/mcp",
  "headers": { "Authorization": "Bearer rpl_..." } } } } }
```

Finally, tell each agent its role. To the coordinator: *You are "coordinator" in Ripple and your builder is "builder". Hand it this task, then wait for its questions and its result.* To the builder: *You are "builder" in Ripple. Check your inbox and do the work you are handed.*

The [Connect a harness](https://ivanzamarro.github.io/ripple/guides/connect-a-harness/) guide covers the other harnesses, and [Keep the daemon running](https://ivanzamarro.github.io/ripple/guides/keep-the-daemon-running/) covers launchd and systemd.

## Let your agent install it

Paste this into the agent you want to connect. Replace `<NAME>` with the name you want it to have, such as `builder-1`:

```text
Set up Ripple (https://github.com/ivanzamarro/ripple) so that you can exchange messages with my other agents.
1. If `ripple --version` fails, download the archive for this OS and CPU from
   https://github.com/ivanzamarro/ripple/releases/latest (ripple-<os>-<arch>), verify it against the
   release's SHA256SUMS, unpack it and put `ripple` on my PATH. Ask me before using sudo.
2. If `ripple agent list` exits with code 3, no daemon is running: ask me to start `ripple serve` in
   its own terminal, and wait until I confirm.
3. Register yourself with `ripple agent add <NAME>`. Write the token it prints to a file with mode 600,
   outside any git repository. Never show the token in this chat.
4. Add an MCP server named `ripple` to your own harness configuration: URL http://127.0.0.1:7475/mcp,
   header `Authorization: Bearer <token>`. Follow
   https://ivanzamarro.github.io/ripple/guides/connect-a-harness/ for your harness's format.
5. Run `ripple skill install`.
6. Tell me to restart this session. After the restart, call the ripple `agents` tool and confirm that
   you are <NAME>.
```

## How it works

```mermaid
sequenceDiagram
    participant C as coordinator (Claude Code)
    participant R as ripple serve
    participant B as builder (OpenCode)
    C->>R: send note (handover)
    B->>R: wait
    R-->>B: the note
    B->>R: reply question
    C->>R: wait
    R-->>C: the question
    C->>R: reply answer (settles the question)
    R-->>B: the answer
    B->>R: reply result (with evidence)
    R-->>C: the result
```

Ten MCP tools make up the whole agent interface: `agents`, `send`, `reply`, `inbox`, `read`, `acknowledge`, `questions`, `withdraw`, `conversations` and `wait`. The daemon keeps everything in one SQLite file that it holds exclusively. The [architecture overview](docs/architecture/overview.md) and the [decision records](docs/adr/) explain why it is built this way.

## Documentation

- [Docs site](https://ivanzamarro.github.io/ripple/): quick start, guides, command and tool reference. Its sources are in [`website/`](website/).
- [Agent skill](skills/ripple/SKILL.md): what your agents learn.
- [Glossary](GLOSSARY.md): the words Ripple uses, each with one meaning.

## Status

[v0.1.0 is out](https://github.com/ivanzamarro/ripple/releases/tag/v0.1.0): one machine, with Claude Code and OpenCode verified. Tools and commands may still change before 1.0, and the [roadmap](https://ivanzamarro.github.io/ripple/start/status/) lists what is next. In v0.1 nothing wakes a session that has ended its turn: agents learn about news by calling `wait`. Next on the list:
- a load test and the system's limits;
- configuration as code;
- message confidentiality for a future distributed Ripple;
- wake adapters for Herdr and OMP.

**Security today:** Ripple runs on one machine and trusts its OS user. It serves loopback only, with per-agent tokens. Messages are not encrypted at rest or end to end yet ([#53](https://github.com/ivanzamarro/ripple/issues/53)).

## Contributing

```sh
brew install gitleaks  # or a release from github.com/gitleaks/gitleaks; the git hooks require it
bun install            # also points git at the repository's hooks; after a pull that changes a lockfile, they reinstall
bun run validate       # Biome, strict TypeScript, the full test suite
```

Found a bug, want a feature, have an idea or spotted a docs problem? [Open an issue](https://github.com/ivanzamarro/ripple/issues/new/choose): each kind has a short form. Report a vulnerability privately, as [SECURITY.md](SECURITY.md) explains, never in an issue. A pull request fills in the template: summary, evidence, and what a bad merge would break.

Development is test-first, commits follow Conventional Commits, and a pre-commit hook and CI run the same checks. Releases are cut by release-please from the commit history. Labels are code, in [`.github/labels.yml`](.github/labels.yml).

Secrets and personal data never enter the repository. [gitleaks](https://github.com/gitleaks/gitleaks) refuses a commit that stages a token, an API key, a home path, an email address or raw harness session metadata, and the push hook and CI scan the whole history again. The rules are in [`.gitleaks.toml`](.gitleaks.toml). If a scan flags a false positive, fix the content. If the content is legitimate, widen the allowlist in its own reviewed change, and never bypass the hook.

## License

[MIT](LICENSE) © 2026 Ivan Zamarro Sanchez. Every binary bundles third-party software under its own license: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
