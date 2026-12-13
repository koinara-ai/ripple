// Workflow run logs and artifacts (item 4 of the go-public audit): both go public with the
// repository, so every one GitHub serves is downloaded as its zip and scanned.
import { type Item, judged } from './report';

// A page of GET /actions/runs or /actions/artifacts, as `gh api --paginate --slurp` answers it.
export type Listing<K extends string, T> = { total_count: number } & Record<K, T[]>;

// Pages shift when a run starts while the audit reads them: each entry is kept once, and a listing
// read short of the total GitHub gives fails rather than pass on what it did not read.
export const listed = <K extends string, T extends { id: number }>(
  name: string,
  key: K,
  pages: Listing<K, T>[],
): { items: T[]; unread: string[] } => {
  const items = [
    ...new Map(pages.flatMap((page) => page[key]).map((each) => [each.id, each])).values(),
  ];
  const total = Math.max(0, ...pages.map(({ total_count }) => total_count));
  return {
    items,
    unread:
      items.length < total
        ? [`${name}: GitHub lists ${total}, the audit read ${items.length}`]
        : [],
  };
};

export type WorkflowRun = {
  id: number;
  status: string;
  run_attempt: number;
  head_sha: string;
  html_url: string;
};

export type Artifact = { id: number; name: string; expired: boolean };

// A zip GitHub serves, the file the audit downloads it to, and what removes a finding in it.
export type Archive = { file: string; path: string; label: string; action: string };

// A re-run keeps serving the logs of every earlier attempt, a run still going may write more logs
// after they are read, and an expired artifact is no longer served.
export const actionsArchives = (
  repository: string,
  runs: WorkflowRun[],
  artifacts: Artifact[],
): { archives: Archive[]; unread: string[] } => ({
  archives: [
    ...runs
      .filter(({ status }) => status === 'completed')
      .flatMap(({ id, run_attempt, html_url }) =>
        Array.from({ length: run_attempt }, (_, index) => ({
          file: `run-${id}-${index + 1}.zip`,
          path: `repos/${repository}/actions/runs/${id}/attempts/${index + 1}/logs`,
          label: `the logs of attempt ${index + 1} of ${html_url}`,
          action: 'delete the run',
        })),
      ),
    ...artifacts
      .filter(({ expired }) => !expired)
      .map(({ id, name }) => ({
        // The name lets an allowlist of scripts/go-public.gitleaks.toml target one kind of artifact.
        file: `artifact-${id}-${name}.zip`,
        path: `repos/${repository}/actions/artifacts/${id}/zip`,
        label: `artifact ${name} (${id})`,
        action: 'delete the artifact',
      })),
  ],
  unread: runs
    .filter(({ status }) => status !== 'completed')
    .map(
      ({ html_url }) => `${html_url} has not finished: wait for it, or cancel or delete the run`,
    ),
});

// A step summary shows on its run's page, but no GitHub API serves it, and the logs do not hold it:
// a run whose commit's workflows or local actions write one fails, since the audit cannot read it.
// `writes` maps each commit to whether its .github/ names GITHUB_STEP_SUMMARY.
// shortcut: a third-party action's own summary is not seen; read it once GitHub serves summaries.
export const stepSummaryProblems = (runs: WorkflowRun[], writes: Map<string, boolean>): string[] =>
  runs.flatMap(({ head_sha, html_url }) => {
    const written = writes.get(head_sha);
    if (written === undefined) {
      return [
        `${html_url}: the audit cannot read the workflows of commit ${head_sha}, so not whether they write a step summary: delete the run`,
      ];
    }
    return written
      ? [
          `${html_url} may show a step summary, which no GitHub API serves for the audit to read: delete the run`,
        ]
      : [];
  });

// gitleaks names a file inside an archive `<path to the zip>!<path inside it>`.
export const archiveFile = (file: string): string =>
  (file.split('!')[0] ?? file).split('/').pop() ?? file;

export const actionsItem = ({
  scanned,
  gone,
  leaks,
  named = [],
  unread,
}: {
  scanned: Archive[];
  gone: Archive[];
  leaks: { file: string; rule: string }[];
  // The archives whose text names a private repository.
  named?: string[];
  unread: string[];
}): Item => {
  const byFile = new Map(scanned.map((archive) => [archive.file, archive]));
  return judged(
    'Workflow run logs and artifacts hold no secret, personal data or private reference',
    [
      ...named.map((file) => {
        const archive = byFile.get(file);
        return `names a private repository in ${archive ? `${archive.label}: ${archive.action}` : file}`;
      }),
      ...leaks.map(({ file, rule }) => {
        const archive = byFile.get(file);
        return archive
          ? `secret or personal data (${rule}) in ${archive.label}: ${archive.action}`
          : `secret or personal data (${rule}) in ${file}, which no downloaded archive matches`;
      }),
      ...unread,
    ],
    [`${scanned.length} archives scanned, ${gone.length} listed that GitHub no longer serves`],
  );
};

// Only 404, and 410 for an artifact that expired since it was listed, mean GitHub no longer serves
// a download: any other failure stops the audit, because counting it as gone could let the item pass.
export const gone = (status: number): boolean => status === 404 || status === 410;

// A rate limit, a server error or a dropped connection may pass; GitHub's 403 for the secondary
// rate limit comes with a Retry-After header, and any other 403 is a refusal.
export const retryable = (status: number, retryAfter: boolean): boolean =>
  status === 429 || status >= 500 || (status === 403 && retryAfter);

// The pause before try `attempt` (from 1): the seconds GitHub asks for, else doubling from 2 s.
export const retryDelaySeconds = (attempt: number, retryAfter: number | null): number =>
  Math.min(60, retryAfter ?? 2 ** attempt);
