# main is guarded by a ruleset kept as code, and release PRs run the checks it requires

`main` is protected by a repository ruleset, declared in `.github/rulesets/main.json` in GitHub's ruleset import format, and applied by the owner through the API or the web UI's import. It targets the default branch, has no bypass actors, refuses deletion and non-fast-forward pushes, merges only by squash through a pull request with no required approval, and requires the check runs `validate` and `secrets` (CI), `conventional` (Commits) and `mutation` (Mutation, since #273), each from the GitHub Actions app (`integration_id` 15368). Release pull requests run those same checks: whenever release-please opens or updates one, the release workflow dispatches CI, Commits and Mutation on its branch (while the repository is private, the release task does, right before the merge: ADR 0020). A workflow run that `GITHUB_TOKEN` starts through `workflow_dispatch` needs no approval, so the four check runs attach to the release PR's head. Dispatched there, Mutation mutates the whole of `src/` instead of a pull request's changed files (ADR 0036).

- **Kept as code, applied by hand.** The file is reviewed like any other change, and `bun run go-public:audit` compares it with the live ruleset once the repository is public. Nothing applies it automatically: changing protection stays the owner's act.
- **Dispatched, the Commits check reads the branch.** It checks the commits since the branch's merge base with `main`, and the title of the branch's open pull request, the same two checks it runs on a `pull_request` event.
- **The strict "up to date" policy is off.** Pull requests merge one by one, often a dozen in a row, and each would otherwise wait for a rebase and a new run. The release build validates again what it builds, because `main` may have moved under a pull request's head before the squash.

## Considered Options

- **Extend the release-pr job's own status to the three contexts:** it validated the release PR and posted one `validate (release PR)` commit status (issue #69). Posting `validate`, `secrets` and `conventional` as statuses would mean running all three checks in that job, a copy of CI and Commits that drifts from them.
- **Approve the pull_request runs by hand:** GitHub now creates the `pull_request` runs of a PR that `GITHUB_TOKEN` opened in an approval-required state. Every release would wait for a person to press "Approve workflows to run", and Commits' `edited` runs, on a title change, never start.
- **An admin bypass on the ruleset:** every agent acts as the owner's account, which is the admin, so a bypass would let any agent merge past the checks. It defeats the guard.
- **A GitHub App token for release-please:** its events start workflows like a person's, with no dispatch. It needs an app created, installed, and its private key stored as a secret and rotated: one more credential to guard, for what a dispatch already does.
- **A personal access token for release-please:** the same, with a token tied to the owner's account, wider than this repository, and one that expires.

## Consequences

- The ruleset is applied only after the history rewrite of issue #139: its non-fast-forward rule would refuse that rewrite's force-push.
- Check-run names are a contract. Renaming the `validate` or `secrets` job of CI, the `conventional` job of Commits, or the `mutation` job of Mutation, blocks every merge until `.github/rulesets/main.json` and the live ruleset follow.
- A `workflow_dispatch` trigger works only once it is on the default branch, so the dispatch can first be proven by the release PR that follows the change.
- The dispatched check runs are not in the release PR's status rollup, so `gh pr checks` lists none on it. The merge gate for every pull request, release PRs included, is `bun run pr:checks <n>`: it waits for the ruleset's required checks on the head commit, read from `.github/rulesets/main.json`, and fails when one fails.
- This decision replaces the release-pr job's own validation and its `validate (release PR)` status, which issue #69 added.
