// The Developer Certificate of Origin check (CONTRIBUTING.md): a commit of a pull request from a
// fork carries a `Signed-off-by:` line that names its author.
export type DcoCommit = { sha: string; authorName: string; authorEmail: string; message: string };

export const dcoProblems = (commits: DcoCommit[]): string[] =>
  commits.flatMap(({ sha, authorName, authorEmail, message }) => {
    const expected = `Signed-off-by: ${authorName} <${authorEmail}>`.toLowerCase();
    const signed = message.split('\n').some((line) => line.trim().toLowerCase() === expected);
    return signed
      ? []
      : [
          `${sha}: no "Signed-off-by: ${authorName} <${authorEmail}>" line: sign with \`git commit -s\``,
        ];
  });
