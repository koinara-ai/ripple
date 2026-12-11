// The commits a push sends, as git log options, from the ref updates git gives the pre-push hook:
// one line per ref, `<local ref> <local sha> <remote ref> <remote sha>`.
export const pushedRanges = (
  updates: string,
  remote: string,
  known: (sha: string) => boolean,
): string[] => {
  const noCommit = /^0+$/;
  // A new branch, or one whose remote commit this clone lacks, is scanned past every commit the
  // remote-tracking refs of <remote> hold. Those refs are trusted as they were last fetched, and a
  // remote with none (a URL, or never fetched) gets its branch scanned whole: CI's full-history
  // scan is the backstop for both.
  const rangeOf = (localSha: string, remoteSha: string): string =>
    noCommit.test(remoteSha) || !known(remoteSha)
      ? `${localSha} --not --remotes=${remote}`
      : `${remoteSha}..${localSha}`;

  return updates
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([, localSha]) => localSha !== undefined && !noCommit.test(localSha))
    .map(([, localSha = '', , remoteSha = '']) => rangeOf(localSha, remoteSha));
};
