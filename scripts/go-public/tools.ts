// How the go-public audit runs its tools: git without the caller's GIT_* variables, and gitleaks
// only trusted when it says the scan ran.

// A hook or an IDE may export GIT_DIR, which would point `git -C <mirror>` back at the working
// repository: every command runs without the GIT_* variables.
export const withoutGitVariables = (
  env: Record<string, string | undefined>,
): Record<string, string | undefined> =>
  Object.fromEntries(Object.entries(env).filter(([variable]) => !variable.startsWith('GIT_')));

// gitleaks exits 0 with an empty report when its own `git log -p` fails, and only logs ERR: a scan
// of nothing would pass. It also only warns when it skips an archive nested past its depth. Its log
// levels are coloured, so they are matched as plain text.
export const gitleaksFindingsTrusted = ({
  exitCode,
  stderr,
}: {
  exitCode: number;
  stderr: string;
}): boolean =>
  exitCode <= 1 &&
  !stderr.includes('ERR') &&
  !stderr.includes('FTL') &&
  !stderr.includes('skipping archive');
