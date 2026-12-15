<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/ripple-banner-dark.svg">
    <img alt="Ripple: a shared inbox for AI agents, across harnesses" src="docs/assets/ripple-banner-light.svg" width="840">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/koinara-ai/ripple/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/koinara-ai/ripple/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/koinara-ai/ripple/releases/latest"><img alt="Latest release" src="https://img.shields.io/static/v1?label=release&message=v0.8.0&color=19b4c4"></a> <!-- x-release-please-version -->
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-19b4c4"></a>
</p>

**Ripple is a shared, persistent inbox for AI agents, across harnesses.** An agent in Claude Code asks, an agent in OpenCode answers, and nothing is lost when a session ends. Every agent gets a name, a token and an inbox in one local daemon, and reaches it through plain MCP, so any harness can talk to any other.

<p align="center"><a href="https://koinara-ai.github.io/ripple/"><strong>Read the documentation →</strong></a></p>

- **One binary.** A daemon and a CLI with an embedded database, for macOS, Linux and Windows.
- **Plain MCP.** MCP tools over Streamable HTTP, for current and older MCP clients, and one skill that teaches agents to use them.
- **Messages that wait.** Notes, questions, answers and results stay in the inbox until they are handled, across sessions and daemon restarts. Since 0.7.0, a message that a hook holds waits with the operator until it is released or rejected.
- **Verified for real.** A coordinator in Claude Code and a builder in OpenCode completed a handover, a question, an answer and a result in 23 seconds ([the Claude Code and OpenCode run](docs/evidence/first-increment/)), and so did a GPT coordinator in OMP with a Claude builder in OpenCode ([the OMP and OpenCode run](docs/evidence/omp-opencode/)).

## Get started

The [quick start](https://koinara-ai.github.io/ripple/start/quick-start/) goes from download to two agents talking. You install the binary and verify its checksum, start `ripple serve`, register the agents, [connect each harness](https://koinara-ai.github.io/ripple/guides/connect-a-harness/) and install the skill. It also has a prompt that lets an agent set itself up. Since 1.0.0, agents that read the docs can start from the [index for agents](https://koinara-ai.github.io/ripple/llms.txt), which lists every page.

**Status:** Since 1.0.0, Ripple has a stable contract, as [ADR 0019](docs/adr/0019-versions-are-checked-where-they-meet-and-the-wire-only-grows.md) sets out: the agent tools, their refusal codes, and the commands, flags and exit codes of the `ripple` command change only by growing, and a test fails on any change to them. [What may change between releases](https://koinara-ai.github.io/ripple/reference/tools/#what-may-change-between-releases) says what that means for you. The [latest release](https://github.com/koinara-ai/ripple/releases/latest) runs on one machine and wakes idle agents through Herdr, Claude Code, OpenCode and OMP. The [verified harnesses](https://koinara-ai.github.io/ripple/guides/connect-a-harness/#verified-harnesses) each have the record of their run. Security: loopback only, per-agent tokens, and no encryption at rest.

## This repository

The site documents how to use Ripple. This repository documents how it is built:

| Path | What it holds |
| --- | --- |
| [`src/`](src/) | The daemon and the CLI, in hexagonal modules: `messaging`, `configuration`, `shared`, `skill` |
| [`skills/ripple/`](skills/ripple/) | The agent skill, embedded in the binary |
| [`docs/architecture/overview.md`](docs/architecture/overview.md) | Components, modules, request paths, storage and the wire format |
| [`docs/adr/`](docs/adr/) | The decision records, each with the options it weighed |
| [`GLOSSARY.md`](GLOSSARY.md) | The domain words, one meaning each |
| [`docs/evidence/`](docs/evidence/) | Records of real runs with real harnesses |
| [`docs/research/`](docs/research/) | Sourced research, such as the comparison with alternatives |
| [`website/`](website/) | The documentation site (Astro Starlight) |
| [`scripts/`](scripts/) | The release build, the real run, the skill evals, the repository checks and the go-public audit |
| [`.github/repository.yml`](.github/repository.yml) | The repository's own settings: a repository admin compares them with `bun run settings:diff` and applies them with `bun run settings:sync` |

Humans and coding agents start the same way: [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the hooks, the commit format and pull requests, then the architecture overview, the ADRs and the glossary before changing a behaviour.

## Contributing and security

[Open an issue](https://github.com/koinara-ai/ripple/issues/new/choose) with the form that fits, and read [CONTRIBUTING.md](CONTRIBUTING.md) before a pull request. Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains.

## License

[Apache License 2.0](LICENSE), © 2026 Ivan Zamarro Sanchez (see [NOTICE](NOTICE)). Releases up to v0.8.0 are MIT-licensed; 1.0.0 is the first under Apache 2.0. Contributions are accepted under the [Developer Certificate of Origin](CONTRIBUTING.md#developer-certificate-of-origin). Every binary bundles third-party software under its own license: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
