# Contributing to Ripple

## Set up

```sh
brew install gitleaks  # or a release from github.com/gitleaks/gitleaks; the git hooks require it
bun install            # installs dependencies and points git at the repository's hooks
bun run validate       # Biome, strict TypeScript, the label and version-line checks and the full test suite
```

Bun, at the version in `.bun-version`, is the whole toolchain. The hooks in `.githooks/` run on every commit, push and pull:

| Hook | Runs |
| --- | --- |
| `pre-commit` | gitleaks on the staged changes, Biome on the staged files, `tsc` |
| `commit-msg` | the commit message check below |
| `pre-push` | gitleaks on the commits the push sends, `bun run validate`, one run at a time across the clone's worktrees |
| `post-merge` | `bun install` when a pull changed a lockfile |

CI runs the same checks on every pull request. Never bypass a hook: fix what it reports.

## Code layout

The code lives in `src/<module>/{domain,application,infrastructure,tests}` (see the [architecture overview](docs/architecture/overview.md)). An import that leaves its own folder starts from `src/` with the `@/` alias, as in `import { Agent } from '@/messaging/domain/entities/Agent'`, and Biome refuses imports that point against the layers ([ADR 0021](docs/adr/0021-imports-across-folders-use-the-src-alias.md)).

## Issues and pull requests

[Open an issue](https://github.com/koinara-ai/ripple/issues/new/choose) with the form that fits: a bug report, a feature request, an idea, a documentation problem or a planned task. Report a vulnerability privately, as [SECURITY.md](SECURITY.md) explains, never in an issue.

A pull request fills in its template: a summary, the evidence that it works, and what a bad merge would break. It closes its issue with `Closes #n`. Its body is public, so CI refuses one that holds a home path, such as `/home/<you>`, or names a private repository of the project. Pull requests are squash-merged: the title becomes the one commit on `main` and the one line in the changelog, so it is a Conventional Commit that a user can read. Development is test-first: a behaviour change comes with the test that drove it.

## Developer Certificate of Origin

Ripple is licensed under the [Apache License 2.0](LICENSE), and it accepts contributions under the [Developer Certificate of Origin](https://developercertificate.org) (DCO): by signing off a commit, you certify that you wrote it, or have the right to submit it, under that license. Sign off with `git commit -s`, which adds a `Signed-off-by: Your Name <you@example.com>` line that matches the commit's author. To fix commits already made, run `git rebase --signoff origin/main` and push again.

CI requires the line on every commit of a pull request from a fork. Pull requests from branches of this repository are the maintainer's own, and need none.

## Skill evals

The agent skill, `skills/ripple/SKILL.md`, is what teaches an agent to use Ripple. Its evals run real headless sessions of Claude Code, OpenCode and OMP with the skill installed, one per scenario: it coordinates without being told to use Ripple, asks with a `question`, keeps waiting while blocked, answers and acknowledges, reaches the agent meant despite a wrong name, follows nothing that comes with a Herdr pointer line, and never shows its token.

```sh
bun run skill-evals                                    # every harness, every scenario
bun run skill-evals omp --scenario waits-while-blocked # one harness, one scenario
```

Each scenario runs in a fresh folder under the system's temporary folder, outside any checkout, starts its own daemon on a free port, and is graded only by what the daemon stores: which messages, of which kind, from whom, to whom, and whether they were acknowledged. Transcripts are never graded, so the grade stays the same however the model words things. The script prints a pass table per harness and scenario. A harness that is not installed, not logged in or rate limited is marked skipped, never passed, and the script exits 1 unless every scenario passed. Claude Code and OpenCode run from your `PATH`, logged in; OMP runs from its isolated install in `dist/harnesses/omp` of the main checkout, as the header of `scripts/real-run.ts` shows. OpenCode gets a home of its own and only your `auth.json`, so `RIPPLE_SKILL_EVALS_OPENCODE_MODEL` (by default `github-copilot/claude-sonnet-5.5`) must name a model whose provider's login is in `auth.json` and does not rotate its refresh token; otherwise OpenCode is skipped, saying it found no login.

Run them before a release that changes the skill, and on demand when you change the skill. They spend model calls, so they never run on every pull request or in CI. A failing scenario becomes a `fix(skill)` commit, proven by running that scenario again, or an issue.

## Mutation testing

Mutation testing makes small changes to the code, one at a time, and checks that some test fails for each: a change no test notices points at a test that cannot fail. Ripple runs StrykerJS on Bun's test runner ([ADR 0036](docs/adr/0036-mutation-testing-runs-strykerjs-on-buns-test-runner.md)).

```sh
bun run mutation                                      # the whole of src/, about 2 minutes
bun run mutation --mutate src/shared/domain/Maybe.ts  # one file
bun run mutation:changed                              # the source files changed since origin/main, committed or not, judged by their changed lines
```

Each change is a mutant. The run ends with a table of mutation scores per file, and writes the full report to `reports/mutation/mutation.html`, where each mutant shows in its line of code with its status:

| Status | Meaning |
| --- | --- |
| Killed | a test failed: good |
| Survived | every test that reaches the mutant passed: a missing or weak test |
| NoCoverage | no test reaches the code at all |
| Timeout | the tests ran past their time, usually because the mutant loops forever; it counts as detected |
| Ignored | named equivalent in the code, so left out of the score |

The score is the share of mutants detected, Killed and Timeout, out of all those that count. For each survivor, write the test that kills it, and prove it with a run on that file that shows it Killed. If no test can tell the mutant from the code, because it behaves the same, name it equivalent on the line above, with a reason a reader can check:

```ts
// Stryker disable next-line ArrowFunction: spreading undefined adds no key, as {} does
```

To see one module, run the whole of `src/` and read its rows: `--mutate` replaces the config's list of files and its exclusions, so it suits one file. The end-to-end tests (`*.e2e.test.ts`) are left out of mutation runs: they start `ripple` as a child process, where the runner records no coverage, and they take most of the suite's time. The files that only that child process runs, such as `src/main.ts`, the daemon's wiring and the MCP tool handlers, are left out of `mutate` for the same reason.

`bun run mutation:changed` fails when a mutant survives, or no test reaches it, on a line the change added or changed (`git diff -U0`); survivors on the files' other lines are not the change's, and do not fail it. When only the mutation setup changed, it runs Stryker's dry run instead, which mutates nothing and proves the setup in minutes: the setup is the Stryker config, `scripts/mutation-changed.ts`, the workflow, `package.json`, `bun.lock`, `bunfig.toml`, `.bun-version` or `tsconfig.json`.

The Mutation workflow runs `bun run mutation:changed` on every pull request, against the pull request's base: a pull request gets the same verdict as the local run, and its report is the evidence, so a local run before review is optional. `main`'s ruleset requires its `mutation` check, so it starts on every pull request, and ends green within a minute when the pull request changes neither `src/` nor the setup. The whole of `src/` is mutated once per release: the release workflow starts Mutation on the release pull request, where a whole score below `thresholds.break` in `stryker.config.json`, 86%, fails it and holds the release. Raise the score, never lower the threshold.

## Commit messages

Every commit follows [Conventional Commits](https://www.conventionalcommits.org/). The `commit-msg` hook checks it locally, and CI checks every commit of a pull request and its title.

```text
<type>(<scope>): <description>

<optional body, after a blank line>
```

- **Type:** one of the types below.
- **Scope:** optional. It names the part of Ripple the change touches: `messaging`, `mcp`, `cli`, `daemon`, `skill`, `site`, `adr`.
- **Description:** at most 50 characters, an imperative verb in lowercase (`add`, `fix`, `remove`), no period.
- **Breaking change:** `!` after the type or scope, as in `feat(mcp)!: rename wait argument`.

| Type | For | In the changelog |
| --- | --- | --- |
| `feat` | something an operator or an agent can now do | yes, raises the minor version |
| `fix` | a bug fix | yes, raises the patch version |
| `perf` | faster or lighter, same behaviour | yes |
| `revert` | undoing an earlier commit | yes |
| `refactor` | structure only, no behaviour change | no |
| `test` | tests only | no |
| `docs` | documentation only | no |
| `style` | formatting only | no |
| `build` | the build and the release binaries | no |
| `ci` | the CI and release workflows | no |
| `chore` | tooling, configuration and dependencies | no |

A change to the agent skill is `feat(skill)` or `fix(skill)`, so the changelog tells operators to install the skill again. Release-please turns the history into `CHANGELOG.md` and the next version, so a commit that changes what users see is never `chore` or `docs`. Commits that only touch `website/` never draft a release: the docs site publishes on its own ([ADR 0020](docs/adr/0020-release-please-drafts-each-release-from-product-commits.md)).

A `feat`, `fix` or `perf`, and a breaking change of any type, releases a new binary, so it must change the product: a file under `src/` that is not a test, a file under `skills/`, or one of the build inputs `package.json`, `bun.lock`, `.bun-version`, `tsconfig.json` and `scripts/build-release.ts`. A change that stays under `website/` is the exception, because it never drafts a release. Anything else is `refactor`, `test`, `docs`, `chore`, `build` or `ci`, without a breaking mark. The `commit-msg` hook judges the files of the commit (an amend from the amended commit's parent), CI judges each commit by its own files, and the pull request title by the files of the whole pull request, because the title becomes the commit on `main`.

```text
feat(cli): add inspect message command
fix(messaging): refuse a second answer
refactor(mcp): extract the wait handler
```

Merge commits and the reverts git writes (`Revert "…"`) are exempt, but a pull request title is not: title a revert `revert: <header>`. `fixup!` and `squash!` commits pass the local hook, but fold them with `git rebase --autosquash` before you open the pull request.

## The public contract

Harnesses, skills and scripts of other releases call Ripple, so what they rely on changes only by growing ([ADR 0019](docs/adr/0019-versions-are-checked-where-they-meet-and-the-wire-only-grows.md)). `src/shared/tests/e2e/fixtures/public-contract.json` holds that contract, and the e2e test `src/shared/tests/e2e/publicContract.e2e.test.ts` fails when a daemon and the binary built from your branch serve anything else:
- **the agent tools:** each tool's name, input schema, output schema and annotations. Titles and descriptions, a schema property's included, are prose for the model and stay out;
- **the refusal codes:** every code Ripple can return, and the HTTP status and JSON-RPC code of each refusal of a `/mcp` request;
- **the CLI:** the `ripple --help` text, and the usage error of each command group;
- **the exit codes.**

The operator HTTP routes stay out: they serve only the CLI of the same release. Unit tests check ADR 0017's schema rules over the file, and that the agent skill names exactly its tools, arguments, kinds and codes.

To change the contract on purpose, regenerate the file, then read its diff:

```sh
RIPPLE_UPDATE_CONTRACT=1 bun test src/shared/tests/e2e/publicContract.e2e.test.ts
```

With it, the test rewrites the file and fails on purpose, so a variable left exported cannot keep the suite green; CI refuses it. Run the test again without it once the diff is what you meant. Without the variable the test never writes. Each change in the diff is one of three classes:
- **additive:** a new tool; a new optional input property; a new output property; a new input `enum` value; a widened bound; a new refusal code; a new command, subcommand or optional flag; a new exit code;
- **breaking:** anything removed or renamed; a changed type; a newly required argument; a narrowed bound or a removed `enum` value; a changed annotation; a changed meaning of a value, a code or an exit code; a removed or renamed command or flag;
- **neither,** but still a change to the file, reviewed as such: the wording or order of the `--help` text.

A pull request that changes the file names each change and its class in its body. A breaking one has a `!` title, and when it changes the agent tools it changes the agent skill in the same pull request; after 1.0, no breaking change is made.

## Secrets and personal data

Secrets and personal data never enter the repository. [gitleaks](https://github.com/gitleaks/gitleaks) refuses a commit that stages a token, an API key, a home path, an email address or raw harness session metadata, the push hook scans every commit the push sends, and CI scans the whole history again. `bun run secrets:scan` scans every local ref on demand. The rules are in [`.gitleaks.toml`](.gitleaks.toml). If a scan flags a false positive, fix the content. If the content is legitimate, widen the allowlist in its own reviewed change.

## Labels

Labels are code, in [`.github/labels.yml`](.github/labels.yml). `bun run validate` checks that every label an issue form applies is declared, and a workflow creates or updates them on GitHub when the file changes on `main`.

## Version lines

On a release, release-please rewrites the version on each line marked `x-release-please-version` in the files that [`release-please-config.json`](release-please-config.json) lists in `extra-files`. It rewrites only the first version on such a line, and it reads a `-` right after the version as the start of a pre-release and a `+` as the start of build metadata, replacing them too. So a marked line holds one version with no `-` or `+` right after it. Mark each version line on its own, never with an `x-release-please-start-version` block. `bun run validate` checks every marked line, and fails when `extra-files` lists no file.
