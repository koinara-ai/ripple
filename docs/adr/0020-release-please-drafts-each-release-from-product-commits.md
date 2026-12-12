# release-please drafts each release, from the commits that change the product

Each release is drafted continuously, the way a changelog drafter works: release-please keeps one release pull request open on `main` (ADR 0011), and every merge that changes the product updates it. The pull request holds the next version, computed from the Conventional Commits merged since the last release, and the `CHANGELOG.md` entry for it. The version bumps in `package.json` and the skill (ADR 0007) ride in the same pull request. Merging it cuts the release. Only commits that touch the product count.

- **The version comes from commit types.** `feat` raises the minor version, `fix` and `perf` the patch, and `!` the minor before 1.0 (`bump-minor-pre-major`). The `commit-msg` hook and the Commits workflow enforce the format, so every commit on `main` can be read this way.
- **The changelog is a file in the repository.** release-please writes `CHANGELOG.md` with Features, Bug Fixes, Performance Improvements and Reverts. Other types stay out of it. The GitHub release carries the same entry.
- **Only the product counts.** `exclude-paths: ["website"]`: a commit whose files are all under `website/` never drafts a release, so a fix to the docs site does not ship a new binary. A commit that also touches the product counts as usual.
- **One changelog entry per pull request.** Pull requests are squash-merged, and the commit title on `main` is the pull request's title, which the Commits workflow keeps a Conventional Commit. The commits inside a pull request stay in the pull request. The changelog groups entries by type under `changelog-sections` in `release-please-config.json`: ✨ Features, 🐛 Bug fixes, ⚡ Performance, ⏪ Reverts and 📚 Documentation. Refactoring, tests, build, CI and maintenance stay out of it.
- **A failed release is rebuilt from its tag.** If the build fails after release-please has tagged, the release stays a draft. The workflow, started by hand with `tag=v<version>`, builds, smoke-tests and publishes that tag. It refuses a tag whose release is no longer a draft, so it never replaces a published release's assets.

## Considered Options

- **Release Drafter** (release-drafter/release-drafter v7.11). It keeps a draft GitHub release up to date from merged pull requests, sorts changes by label, path or Conventional Commit predicates, and resolves the next version into `$RESOLVED_VERSION`. It does not write `CHANGELOG.md` or bump versions in files. Adopting it would take a custom step that turns the draft into `CHANGELOG.md`, rewrites `package.json` and the skill's version line, and commits to `main` from a bot. That step is what release-please already does, so it would be a second tool reimplementing the first.
- **Release Drafter for the release notes, beside release-please:** two tools would write two sets of notes for one release, and they could disagree.
- **Labels instead of commit types for the version:** every pull request would need a version label applied by hand, or by an autolabeler that parses the title, which the commit check already enforces.
- **Every commit counts, the site included:** the 0.1.1 release pull request was opened by a single `fix(site)` commit. It would have shipped a binary identical to 0.1.0.

- **git-cliff** (`cliff.toml`, the most used changelog generator, 12k stars on 2026-12-11), with Tera templates grouped by commit type. It renders `CHANGELOG.md` well, but it would be a second writer of the file beside release-please, which also bumps the versions and tags. With squash merges, release-please's sections give one entry per pull request with no second tool.
- **Keep merge commits:** every TDD commit reaches `main`, and v0.2.0's notes listed 72 entries for six pull requests, whatever tool renders them.

## Consequences

- A docs-site change is published by the docs workflow when it merges, without a release.
- A change to the skill is under `skills/`, not `website/`, so it always drafts a release (ADR 0007).
- release-please opens the release pull request with `GITHUB_TOKEN`, whose pull request events start no unapproved run. The release workflow dispatches the checks `main` requires on it instead (ADR 0034). (Amended: the release pull request was validated by hand until issue #69; ADR 0034's dispatch replaces that, and the release-pr job's own `validate (release PR)` status.)
