# Releases are cut by release-please and built on one Linux runner

release-please keeps a release pull request open on `main`, built from the conventional commits merged since the last release: the next version and its `CHANGELOG.md` entry. Merging that pull request tags a draft release and starts the build. One `ubuntu-latest` job cross-compiles every target with `bun build --compile`. Each binary must then start on a runner of its own operating system and architecture, and only after that is the release published. (Amended, issue #484: the assets are attached to the draft before the smoke jobs run, and while GitHub's runners refuse jobs the build runs on the self-hosted Linux runner of ADR 0010.) A Linux runner can build the macOS binaries because Bun picks its Mach-O path from the target, not the host, and signs arm64 binaries ad hoc in-process: a `darwin-arm64` binary cross-compiled by Bun 1.4.5 reports `Signature=adhoc` and runs on Apple silicon.

- **Version.** One package and one version: the `version` in `package.json`, tags `v<version>`, and `bump-minor-pre-major`, so a breaking change before 1.0 raises the minor version. Features, fixes, performance changes and reverts reach the changelog; other commit types do not.
- **Skill version.** The skill's frontmatter line `version: "<version>" # x-release-please-version` is an `extra-files` entry of type `generic`, which rewrites the version on that line and nothing else (ADR 0007).
- **Targets.** `linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`, `windows-x64` and `windows-arm64`. The x64 targets use Bun's `baseline` builds, which run on CPUs without AVX2.
- **Build flags.** `--minify --sourcemap`, so a stack trace names TypeScript files and lines, and `--no-compile-autoload-dotenv --no-compile-autoload-bunfig`. By default a compiled Bun program loads the `.env` and `bunfig.toml` of the directory it starts in, so `ripple` started inside a project would read that project's settings.
- **Assets.** For each target, `ripple-<os>-<arch>.tar.gz` (`.zip` for Windows) holding the binary, `LICENSE` and `THIRD_PARTY_NOTICES.md`. Then `SKILL.md` (ADR 0007), and `SHA256SUMS` covering every other asset. Asset names carry no version, so `releases/latest/download/<asset>` is a stable link.
- **Draft until complete.** release-please creates the release as a draft and creates its tag at once (`draft`, `force-tag-creation`). The workflow publishes the release after the upload, so no published release lacks an asset. (Amended, issue #484: the draft job uploads every asset to the draft right after the build, and publish only turns the draft into a release, so a release whose smoke jobs cannot run yet still has a complete draft, ADR 0020.)
- **Smoke test.** Before the release is published, each archive is unpacked on `ubuntu-latest`, `ubuntu-24.04-arm`, `macos-15-intel`, `macos-latest`, `windows-latest` and `windows-11-arm`, and `ripple --version` must print the version being released.
- **Dry run.** Starting the workflow by hand on any branch runs the build and the smoke test, and releases nothing.

## Considered Options

- **A macOS runner for the macOS targets:** needed only if a binary built elsewhere lacked a valid signature, and Bun signs it the same on any host. The native smoke test fails a release if that ever changes.
- **One build job per target on its own runner:** six jobs and six Bun setups produce the same bytes that one Linux job produces.
- **semantic-release, Changesets or hand-made tags:** semantic-release releases on every merge, and Changesets needs a file for every change. release-please derives the changelog from the commits that the TDD workflow already writes, and the maintainer decides when to release by merging one pull request.
- **Raw binaries as assets:** an archive is about half the download (49 MiB against 104 MiB for a `linux-x64` probe build), keeps the executable bit and carries the license.
- **Publishing the release when it is tagged:** for the minutes the build takes, `latest` would point at a release with no binaries.
- **release-please's `yaml` updater for the skill:** it parses the Markdown body as a second YAML document and rewrites the whole file, dropping its headings.
- **musl targets for Alpine:** not in this version. Bun can build them when someone asks.

## Consequences

- The macOS binaries are not notarized, which needs an Apple Developer ID. macOS refuses to open a binary downloaded through a browser until its quarantine attribute is removed. Downloads with `curl` are not quarantined. The `darwin-x64` binary keeps Bun's original signature, which the build invalidates. Rosetta runs it on Apple silicon; the smoke test on `macos-15-intel` is what shows that an Intel Mac runs it too.
- release-please opens its pull requests with the workflow's `GITHUB_TOKEN`. The repository must allow GitHub Actions to create pull requests. CI does not run on those pull requests, so the release build runs `validate` itself before it compiles. If branch protection ever requires CI, the action needs a token of a real account or app.
- Changes to the skill are committed as `feat(skill)` or `fix(skill)`, never `docs(skill)`, so they reach the changelog and tell operators to run `ripple skill install` again.
- Each binary bundles the Bun runtime (MIT, which statically links the LGPL-2 JavaScriptCore) and Ripple's npm dependencies, so `THIRD_PARTY_NOTICES.md` must cover them before the first release.
- `ripple --version` must exist from the first scaffold, because the smoke test runs it.
