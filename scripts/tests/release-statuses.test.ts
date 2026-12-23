import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ruleset from '../../.github/rulesets/main.json';
import releasePlease from '../../release-please-config.json';
import { requiredChecks } from '../required-checks';

type Job = {
  if?: string;
  needs?: string[];
  uses?: string;
  with?: Record<string, string>;
  permissions?: Record<string, string>;
  steps?: { run?: string }[];
};
type Workflow = { permissions?: Record<string, string>; jobs: Record<string, Job> };

const workflow = (file: string): Workflow =>
  Bun.YAML.parse(readFileSync(`.github/workflows/${file}`, 'utf8')) as Workflow;

const callers = ['ci.yml', 'commits.yml', 'mutation.yml'];
// A workflow expression as the YAML holds it.
const expression = (body: string): string => `\${{ ${body} }}`;
const reusable = workflow('release-statuses.yml');
const post = reusable.jobs.post as Job;
const script = post.steps?.find((step) => step.run !== undefined)?.run ?? '';

const scratch = mkdtempSync(join(tmpdir(), 'release-statuses-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// A stand-in for gh: logs each call, and answers a check-runs read through the step's own --jq.
const fakeGh = join(scratch, 'gh');
writeFileSync(
  fakeGh,
  '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$GH_LOG"\nif [[ "$2" == *check-runs* ]]; then jq -r "$4" <<<"$FAKE_CHECK_RUNS"; fi\n',
  { mode: 0o755 },
);
writeFileSync(join(scratch, 'step.sh'), script);

let nextLog = 0;
// Runs the step as GitHub runs a bash step, and gives back every gh call it made.
const ghCalls = (results: Record<string, string>, checkRuns: object[] = []): string[] => {
  const log = join(scratch, `gh-${nextLog++}.log`);
  writeFileSync(log, '');
  const step = Bun.spawnSync(
    ['bash', '--noprofile', '--norc', '-eo', 'pipefail', join(scratch, 'step.sh')],
    {
      env: {
        PATH: `${scratch}:${process.env.PATH}`,
        GH_LOG: log,
        FAKE_CHECK_RUNS: JSON.stringify({ check_runs: checkRuns }),
        RESULTS: JSON.stringify(
          Object.fromEntries(Object.entries(results).map(([job, result]) => [job, { result }])),
        ),
        RUN_URL: 'https://github.com/koinara-ai/ripple/actions/runs/1',
        GITHUB_REPOSITORY: 'koinara-ai/ripple',
        GITHUB_SHA: 'abc',
      },
    },
  );
  expect(step.exitCode).toBe(0);
  return readFileSync(log, 'utf8').split('\n').filter(Boolean);
};

const mirror = (results: Record<string, string>, checkRuns: object[] = []): string[] =>
  ghCalls(results, checkRuns).filter((call) =>
    call.startsWith('api repos/koinara-ai/ripple/statuses/'),
  );

const posted = (context: string, state: string, description: string): string =>
  `api repos/koinara-ai/ripple/statuses/abc -f state=${state} -f context=${context} -f target_url=https://github.com/koinara-ai/ripple/actions/runs/1 -f description=${description}`;

const checkRun = (id: number, conclusion: string | null) => ({
  id,
  status: conclusion === null ? 'in_progress' : 'completed',
  conclusion,
  html_url: `https://github.com/koinara-ai/ripple/runs/${id}`,
});

describe('the status a dispatched release PR run posts for a required job', () => {
  it.each([
    ['success', 'success'],
    ['cancelled', 'error'],
    ['failure', 'failure'],
    ['skipped', 'failure'],
  ])('mirrors a %s job as %s', (result, state) => {
    expect(mirror({ validate: result })).toEqual([
      posted('validate', state, `validate: ${result}`),
    ]);
  });

  it('posts one status per required job, each named as its job', () => {
    expect(mirror({ secrets: 'success', validate: 'failure' })).toEqual([
      posted('secrets', 'success', 'secrets: success'),
      posted('validate', 'failure', 'validate: failure'),
    ]);
  });

  it('posts failure for a successful job when the latest completed check run of its name failed', () => {
    const runs = [checkRun(1, 'success'), checkRun(3, null), checkRun(2, 'failure')];

    expect(mirror({ validate: 'success' }, runs)).toEqual([
      posted(
        'validate',
        'failure',
        'the latest validate check run failed: https://github.com/koinara-ai/ripple/runs/2',
      ),
    ]);
  });

  it.each(['success', 'neutral', 'skipped'])(
    'posts success when the latest completed check run of its name is %s',
    (conclusion) => {
      const runs = [checkRun(1, 'failure'), checkRun(2, conclusion)];

      expect(mirror({ validate: 'success' }, runs)).toEqual([
        posted('validate', 'success', 'validate: success'),
      ]);
    },
  );

  it('reads only the check runs of the Actions app, by the job name, on the run commit', () => {
    const calls = ghCalls({ validate: 'success' });

    expect(calls[0]).toStartWith(
      'api repos/koinara-ai/ripple/commits/abc/check-runs?check_name=validate&app_id=15368&filter=all&per_page=100 --jq ',
    );
  });
});

describe('who posts a release PR status', () => {
  it('posts only from a dispatch on release-please branch', () => {
    const component = releasePlease.packages['.']['package-name'];

    expect(post.if).toBe(
      `github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/release-please--branches--main--components--${component}'`,
    );
  });

  it('holds the statuses permission on the posting job alone', () => {
    expect(reusable.permissions).toEqual({});
    expect(post.permissions).toEqual({ statuses: 'write', checks: 'read' });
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
      permissions: { statuses: 'write', checks: 'read' },
      uses: './.github/workflows/release-statuses.yml',
      with: { results: expression('toJSON(needs)') },
    });
    expect(permissions?.statuses).toBeUndefined();
    expect(owned.map((job) => jobs[job]?.permissions?.statuses)).toEqual(
      owned.map(() => undefined),
    );
  });
});
