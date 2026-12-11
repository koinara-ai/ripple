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
| `pre-push` | gitleaks on the commits the push sends, `bun run validate` |
| `post-merge` | `bun install` when a pull changed a lockfile |

CI runs the same checks on every pull request. Never bypass a hook: fix what it reports.

## Code layout

The code lives in `src/<module>/{domain,application,infrastructure,tests}` (see the [architecture overview](docs/architecture/overview.md)). An import that leaves its own folder starts from `src/` with the `@/` alias, as in `import { Agent } from '@/messaging/domain/entities/Agent'`, and Biome refuses imports that point against the layers ([ADR 0021](docs/adr/0021-imports-across-folders-use-the-src-alias.md)).

## Issues and pull requests

[Open an issue](https://github.com/ivanzamarro/ripple/issues/new/choose) with the form that fits: a bug report, a feature request, an idea, a documentation problem or a planned task. Report a vulnerability privately, as [SECURITY.md](SECURITY.md) explains, never in an issue.

A pull request fills in its template: a summary, the evidence that it works, and what a bad merge would break. It closes its issue with `Closes #n`. Pull requests are squash-merged: the title becomes the one commit on `main` and the one line in the changelog, so it is a Conventional Commit that a user can read. Development is test-first: a behaviour change comes with the test that drove it.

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

Merge commits and the reverts git writes (`Revert "…"`) are exempt. `fixup!` and `squash!` commits pass the local hook, but fold them with `git rebase --autosquash` before you open the pull request.

## Secrets and personal data

Secrets and personal data never enter the repository. [gitleaks](https://github.com/gitleaks/gitleaks) refuses a commit that stages a token, an API key, a home path, an email address or raw harness session metadata, the push hook scans every commit the push sends, and CI scans the whole history again. `bun run secrets:scan` scans every local ref on demand. The rules are in [`.gitleaks.toml`](.gitleaks.toml). If a scan flags a false positive, fix the content. If the content is legitimate, widen the allowlist in its own reviewed change.

## Labels

Labels are code, in [`.github/labels.yml`](.github/labels.yml). `bun run validate` checks that every label an issue form applies is declared, and a workflow creates or updates them on GitHub when the file changes on `main`.

## Version lines

On a release, release-please rewrites the version on each line marked `x-release-please-version` in the files that [`release-please-config.json`](release-please-config.json) lists in `extra-files`. It rewrites only the first version on such a line, and it reads a `-` right after the version as the start of a pre-release and a `+` as the start of build metadata, replacing them too. So a marked line holds one version with no `-` or `+` right after it. Mark each version line on its own, never with an `x-release-please-start-version` block. `bun run validate` checks every marked line, and fails when `extra-files` lists no file.
