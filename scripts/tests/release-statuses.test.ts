import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ruleset from '../../.github/rulesets/main.json';
import releasePlease from '../../release-please-config.json';
import { releaseBranch, requiredChecks } from '../required-checks';

type Job = {
  if?: string;
  needs?: string[];
  uses?: string;
  with?: Record<string, string>;
  permissions?: Record<string, string>;
  steps?: { run?: string; shell?: string }[];
};
type Workflow = { permissions?: Record<string, string>; jobs: Record<string, Job> };

const workflow = (file: string): Workflow =>
  Bun.YAML.parse(
    readFileSync(join(import.meta.dir, '..', '..', '.github', 'workflows', file), 'utf8'),
  ) as Workflow;

const callers = ['ci.yml', 'commits.yml', 'mutation.yml'];
// A workflow expression as the YAML holds it.
const expression = (body: string): string => `\${{ ${body} }}`;
const reusable = workflow('release-statuses.yml');
const post = reusable.jobs.post as Job;
const mirrorStep = post.steps?.find((step) => step.run !== undefined);
const script = mirrorStep?.run ?? '';
// The command GitHub runs a step's script with: `shell: bash` adds pipefail, the default does not.
const shell =
  mirrorStep?.shell === 'bash'
    ? ['bash', '--noprofile', '--norc', '-eo', 'pipefail']
    : ['bash', '-e'];

const scratch = mkdtempSync(join(tmpdir(), 'release-statuses-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// A stand-in for gh: logs each call, and answers a paginated read page by page through the step's
// own --jq, its last argument, as gh does.
writeFileSync(
  join(scratch, 'gh'),
  [
    '#!/usr/bin/env bash',
    'printf "%s\\n" "$*" >> "$GH_LOG"',
    'if [ -n "$FAKE_FAIL" ] && [[ "$3" == *"$FAKE_FAIL"* ]]; then exit 1; fi',
    '[ "$2" = --paginate ] || exit 0',
    'case "$3" in *actions/runs*) pages=$FAKE_RUN_PAGES ;; *) pages=$FAKE_CHECK_RUN_PAGES ;; esac',
    'for expression; do :; done',
    'jq -c \'.[]\' <<<"$pages" | while read -r page; do jq -r "$expression" <<<"$page"; done',
    '',
  ].join('\n'),
  { mode: 0o755 },
);
writeFileSync(join(scratch, 'step.sh'), script);

type CheckRun = {
  id: number;
  status: string;
  conclusion: string | null;
  check_suite: { id: number };
};

// The commit's pull_request runs' check suites, and the check runs of the job's name, each in pages.
// `failing` names a read whose gh call fails, by a part of its URL.
type Commit = { pullRequestSuites?: number[][]; checkRuns?: CheckRun[][]; failing?: string };

let nextLog = 0;
// Runs the step as GitHub runs it, and gives back its exit code and every gh call it made.
const runStep = (
  results: Record<string, string>,
  { pullRequestSuites = [[]], checkRuns = [[]], failing = '' }: Commit = {},
): { exitCode: number; calls: string[] } => {
  const log = join(scratch, `gh-${nextLog++}.log`);
  writeFileSync(log, '');
  const step = Bun.spawnSync([...shell, join(scratch, 'step.sh')], {
    env: {
      PATH: `${scratch}:${process.env.PATH}`,
      GH_LOG: log,
      FAKE_FAIL: failing,
      FAKE_RUN_PAGES: JSON.stringify(
        pullRequestSuites.map((page) => ({
          workflow_runs: page.map((id) => ({ check_suite_id: id })),
        })),
      ),
      FAKE_CHECK_RUN_PAGES: JSON.stringify(
        checkRuns.map((page) => ({
          check_runs: page.map((run) => ({
            ...run,
            html_url: `https://github.com/koinara-ai/ripple/runs/${run.id}`,
          })),
        })),
      ),
      RESULTS: JSON.stringify(
        Object.fromEntries(Object.entries(results).map(([job, result]) => [job, { result }])),
      ),
      RUN_URL: 'https://github.com/koinara-ai/ripple/actions/runs/1',
      GITHUB_REPOSITORY: 'koinara-ai/ripple',
      GITHUB_SHA: 'abc',
    },
  });
  return { exitCode: step.exitCode, calls: readFileSync(log, 'utf8').split('\n').filter(Boolean) };
};

const isStatus = (call: string): boolean =>
  call.startsWith('api repos/koinara-ai/ripple/statuses/');

const ghCalls = (results: Record<string, string>, commit: Commit = {}): string[] => {
  const { exitCode, calls } = runStep(results, commit);
  expect(exitCode).toBe(0);
  return calls;
};

const mirror = (results: Record<string, string>, commit: Commit = {}): string[] =>
  ghCalls(results, commit).filter(isStatus);

const posted = (context: string, state: string, description: string): string =>
  `api repos/koinara-ai/ripple/statuses/abc -f state=${state} -f context=${context} -f target_url=https://github.com/koinara-ai/ripple/actions/runs/1 -f description=${description}`;

const failedOn = (id: number): string =>
  posted(
    'validate',
    'failure',
    `a pull_request validate check run failed: https://github.com/koinara-ai/ripple/runs/${id}`,
  );
const passed = posted('validate', 'success', 'validate: success');

const checkRun = (id: number, conclusion: string | null, suite: number): CheckRun => ({
  id,
  status: conclusion === null ? 'in_progress' : 'completed',
  conclusion,
  check_suite: { id: suite },
});

// Suite 10 is a pull_request run's; suites 20 and 30 are dispatched runs', this one's last.
const pullRequest = 10;

describe('the status a dispatched release PR run posts for a required job', () => {
  it.each([
    ['success', 'success'],
    ['failure', 'failure'],
    ['skipped', 'failure'],
  ])('mirrors a %s job as %s', (result, state) => {
    expect(mirror({ validate: result })).toEqual([
      posted('validate', state, `validate: ${result}`),
    ]);
  });

  it('posts nothing for a cancelled job, so a run a newer dispatch cancelled paints nothing', () => {
    expect(mirror({ validate: 'cancelled', secrets: 'success' })).toEqual([
      posted('secrets', 'success', 'secrets: success'),
    ]);
  });

  it('posts one status per required job, each named as its job', () => {
    expect(mirror({ secrets: 'success', validate: 'failure' })).toEqual([
      posted('secrets', 'success', 'secrets: success'),
      posted('validate', 'failure', 'validate: failure'),
    ]);
  });

  it('posts failure when an older pull_request check run of the name failed', () => {
    const commit = {
      pullRequestSuites: [[pullRequest]],
      checkRuns: [[checkRun(1, 'failure', pullRequest), checkRun(2, 'success', 30)]],
    };

    expect(mirror({ validate: 'success' }, commit)).toEqual([failedOn(1)]);
  });

  it('posts success over an older dispatched run that failed, so a re-dispatch after a fix passes', () => {
    const commit = { checkRuns: [[checkRun(1, 'failure', 20), checkRun(2, 'success', 30)]] };

    expect(mirror({ validate: 'success' }, commit)).toEqual([passed]);
  });

  it.each([
    ['in order', [checkRun(1, 'failure', pullRequest), checkRun(2, 'success', pullRequest)]],
    ['newest first', [checkRun(2, 'success', pullRequest), checkRun(1, 'failure', pullRequest)]],
  ])(
    'posts success when a passing re-run attempt superseded a failed one, listed %s',
    (_order, runs) => {
      expect(
        mirror({ validate: 'success' }, { pullRequestSuites: [[pullRequest]], checkRuns: [runs] }),
      ).toEqual([passed]);
    },
  );

  it.each([
    ['in order', [checkRun(1, 'success', pullRequest), checkRun(2, 'failure', pullRequest)]],
    ['newest first', [checkRun(2, 'failure', pullRequest), checkRun(1, 'success', pullRequest)]],
  ])(
    'posts failure when a failed re-run attempt superseded a passing one, listed %s',
    (_order, runs) => {
      expect(
        mirror({ validate: 'success' }, { pullRequestSuites: [[pullRequest]], checkRuns: [runs] }),
      ).toEqual([failedOn(2)]);
    },
  );

  it('judges each pull_request run on its own, so a later run of another suite hides no failure', () => {
    const commit = {
      pullRequestSuites: [[pullRequest, 11]],
      checkRuns: [[checkRun(1, 'failure', pullRequest), checkRun(2, 'success', 11)]],
    };

    expect(mirror({ validate: 'success' }, commit)).toEqual([failedOn(1)]);
  });

  it.each(['success', 'neutral', 'skipped'])(
    'posts success when the pull_request check run of the name is %s',
    (conclusion) => {
      const commit = {
        pullRequestSuites: [[pullRequest]],
        checkRuns: [[checkRun(1, conclusion, pullRequest)]],
      };

      expect(mirror({ validate: 'success' }, commit)).toEqual([passed]);
    },
  );

  it('leaves a pull_request check run still in progress to the merge gate', () => {
    const commit = {
      pullRequestSuites: [[pullRequest]],
      checkRuns: [[checkRun(1, null, pullRequest)]],
    };

    expect(mirror({ validate: 'success' }, commit)).toEqual([passed]);
  });

  it('reads every page of the pull_request runs and of the check runs', () => {
    const commit = {
      pullRequestSuites: [[40], [pullRequest]],
      checkRuns: [[checkRun(2, 'success', 30)], [checkRun(1, 'failure', pullRequest)]],
    };

    expect(mirror({ validate: 'success' }, commit)).toEqual([failedOn(1)]);
  });

  it.each([
    ['the pull_request runs', 'actions/runs'],
    ['the check runs', 'check-runs'],
  ])('fails and posts nothing when gh cannot read %s', (_read, failing) => {
    const { exitCode, calls } = runStep({ validate: 'success' }, { failing });

    expect(exitCode).not.toBe(0);
    expect(calls.filter(isStatus)).toEqual([]);
  });

  it('reads the pull_request runs of the commit, and the Actions app check runs of the job name', () => {
    const calls = ghCalls({ validate: 'success' });

    expect(calls.slice(0, 2).map((call) => call.split(' --jq ')[0])).toEqual([
      'api --paginate repos/koinara-ai/ripple/actions/runs?head_sha=abc&event=pull_request&per_page=100',
      'api --paginate repos/koinara-ai/ripple/commits/abc/check-runs?check_name=validate&app_id=15368&filter=all&per_page=100',
    ]);
  });
});

describe('who posts a release PR status', () => {
  it('names release-please branch as release-please names it for this repository package', () => {
    const component = releasePlease.packages['.']['package-name'];

    expect(releaseBranch).toBe(`release-please--branches--main--components--${component}`);
  });

  it('posts only from a dispatch on release-please branch', () => {
    expect(post.if).toBe(
      `github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/${releaseBranch}'`,
    );
  });

  it('holds the statuses permission on the posting job alone', () => {
    expect(reusable.permissions).toEqual({});
    expect(post.permissions).toEqual({ statuses: 'write', checks: 'read', actions: 'read' });
  });

  it.each(callers)('%s calls it after every required job it owns, on a dispatch only', (file) => {
    const { permissions, jobs } = workflow(file);
    const owned = requiredChecks(ruleset)
      .map(({ context }) => context)
      .filter((context) => context in jobs);

    expect(owned.length).toBeGreaterThan(0);
    expect(jobs.statuses).toEqual({
      needs: owned,
      if: expression("always() && github.event_name == 'workflow_dispatch'"),
      permissions: { statuses: 'write', checks: 'read', actions: 'read' },
      uses: './.github/workflows/release-statuses.yml',
      with: { results: expression('toJSON(needs)') },
    });
    expect(permissions?.statuses).toBeUndefined();
    expect(owned.map((job) => jobs[job]?.permissions?.statuses)).toEqual(
      owned.map(() => undefined),
    );
  });
});
