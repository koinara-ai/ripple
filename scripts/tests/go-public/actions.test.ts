import { describe, expect, it } from 'bun:test';
import {
  actionsArchives,
  actionsItem,
  archiveFile,
  gone,
  listed,
  retryable,
  retryDelaySeconds,
  stepSummaryProblems,
} from '../../go-public/actions';

const repository = 'owner/ripple';

describe('listed', () => {
  it('reads every entry GitHub lists, once', () => {
    const pages = [
      { total_count: 2, workflow_runs: [{ id: 1 }, { id: 2 }] },
      { total_count: 2, workflow_runs: [{ id: 2 }] },
    ];

    const found = listed('the workflow runs', 'workflow_runs', pages);

    expect(found).toEqual({ items: [{ id: 1 }, { id: 2 }], unread: [] });
  });

  it('reports a listing read short of its total', () => {
    const pages = [{ total_count: 3, artifacts: [{ id: 1 }, { id: 2 }] }];

    const found = listed('the artifacts', 'artifacts', pages);

    expect(found.unread).toEqual(['the artifacts: GitHub lists 3, the audit read 2']);
  });

  it('takes the largest total any page gives, as a run started while reading raises it', () => {
    const pages = [
      { total_count: 2, workflow_runs: [{ id: 1 }] },
      { total_count: 3, workflow_runs: [{ id: 2 }] },
    ];

    const found = listed('the workflow runs', 'workflow_runs', pages);

    expect(found.unread).toEqual(['the workflow runs: GitHub lists 3, the audit read 2']);
  });

  it('passes an empty listing', () => {
    const pages = [{ total_count: 0, artifacts: [] }];

    const found = listed('the artifacts', 'artifacts', pages);

    expect(found).toEqual({ items: [], unread: [] });
  });
});

describe('actionsArchives', () => {
  const run = (id: number, status = 'completed', runAttempt = 1) => ({
    id,
    status,
    run_attempt: runAttempt,
    head_sha: `sha-${id}`,
    html_url: `https://github.com/${repository}/actions/runs/${id}`,
  });

  it("downloads a finished run's logs, which deleting the run removes", () => {
    const runs = [run(7)];

    const found = actionsArchives(repository, runs, []);

    expect(found).toEqual({
      archives: [
        {
          file: 'run-7-1.zip',
          path: `repos/${repository}/actions/runs/7/attempts/1/logs`,
          label: `the logs of attempt 1 of https://github.com/${repository}/actions/runs/7`,
          action: 'delete the run',
        },
      ],
      unread: [],
    });
  });

  it('downloads the logs of every attempt of a re-run, since GitHub serves each', () => {
    const runs = [run(7, 'completed', 2)];

    const found = actionsArchives(repository, runs, []);

    expect(found.archives.map(({ path }) => path)).toEqual([
      `repos/${repository}/actions/runs/7/attempts/1/logs`,
      `repos/${repository}/actions/runs/7/attempts/2/logs`,
    ]);
  });

  it('reports a run that has not finished, whose logs are not all written yet', () => {
    const runs = [run(7, 'in_progress')];

    const found = actionsArchives(repository, runs, []);

    expect(found).toEqual({
      archives: [],
      unread: [
        `https://github.com/${repository}/actions/runs/7 has not finished: wait for it, or cancel or delete the run`,
      ],
    });
  });

  it('downloads an artifact GitHub still serves, which deleting the artifact removes', () => {
    const artifacts = [
      { id: 9, name: 'release', expired: false },
      { id: 10, name: 'old', expired: true },
    ];

    const found = actionsArchives(repository, [], artifacts);

    expect(found.archives).toEqual([
      {
        file: 'artifact-9-release.zip',
        path: `repos/${repository}/actions/artifacts/9/zip`,
        label: 'artifact release (9)',
        action: 'delete the artifact',
      },
    ]);
  });
});

describe('stepSummaryProblems', () => {
  const run = (id: number) => ({
    id,
    status: 'completed',
    run_attempt: 1,
    head_sha: `sha-${id}`,
    html_url: `https://github.com/${repository}/actions/runs/${id}`,
  });

  it('reports a run whose workflows write a step summary, which no GitHub API serves', () => {
    const problems = stepSummaryProblems([run(7)], new Map([['sha-7', true]]));

    expect(problems).toEqual([
      `https://github.com/${repository}/actions/runs/7 may show a step summary, which no GitHub API serves for the audit to read: delete the run`,
    ]);
  });

  it('reports a run whose workflows the audit could not read', () => {
    const problems = stepSummaryProblems([run(7)], new Map());

    expect(problems).toEqual([
      `https://github.com/${repository}/actions/runs/7: the audit cannot read the workflows of commit sha-7, so not whether they write a step summary: delete the run`,
    ]);
  });

  it('passes a run whose workflows write no step summary', () => {
    expect(stepSummaryProblems([run(7)], new Map([['sha-7', false]]))).toEqual([]);
  });
});

describe('archiveFile', () => {
  it('names the downloaded zip a finding inside it is in', () => {
    const file = archiveFile('/tmp/audit/actions/run-7-1.zip!1_build/3_Test.txt');

    expect(file).toBe('run-7-1.zip');
  });
});

describe('actionsItem', () => {
  const logs = {
    file: 'run-7.zip',
    path: 'repos/owner/ripple/actions/runs/7/logs',
    label: 'the logs of run 7',
    action: 'delete the run',
  };
  const artifact = {
    file: 'artifact-9.zip',
    path: 'repos/owner/ripple/actions/artifacts/9/zip',
    label: 'artifact release (9)',
    action: 'delete the artifact',
  };

  it('passes when no archive holds a finding, counting what it scanned and what is gone', () => {
    const item = actionsItem({ scanned: [logs], gone: [artifact], leaks: [], unread: [] });

    expect(item).toEqual({
      title: 'Workflow run logs and artifacts hold no secret, personal data or private reference',
      status: 'PASS',
      details: ['1 archives scanned, 1 listed that GitHub no longer serves'],
    });
  });

  it('names the action that removes each finding', () => {
    const item = actionsItem({
      scanned: [logs, artifact],
      gone: [],
      leaks: [
        { file: 'run-7.zip', rule: 'personal-home-path' },
        { file: 'artifact-9.zip', rule: 'ripple-agent-token' },
      ],
      unread: ['run 8 has not finished'],
    });

    expect(item.status).toBe('FAIL');
    expect(item.details).toEqual([
      'secret or personal data (personal-home-path) in the logs of run 7: delete the run',
      'secret or personal data (ripple-agent-token) in artifact release (9): delete the artifact',
      'run 8 has not finished',
      '2 archives scanned, 0 listed that GitHub no longer serves',
    ]);
  });

  it('names the archive that names a private repository, and what removes it', () => {
    const item = actionsItem({
      scanned: [logs, artifact],
      gone: [],
      leaks: [],
      named: ['run-7.zip'],
      unread: [],
    });

    expect(item.status).toBe('FAIL');
    expect(item.details[0]).toBe('names a private repository in the logs of run 7: delete the run');
  });

  it('reports a finding in a file no archive matches', () => {
    const item = actionsItem({
      scanned: [logs],
      gone: [],
      leaks: [{ file: 'other.zip', rule: 'personal-email' }],
      unread: [],
    });

    expect(item.details[0]).toBe(
      'secret or personal data (personal-email) in other.zip, which no downloaded archive matches',
    );
  });
});

describe('gone', () => {
  it('counts an archive GitHub answers 404 or 410 for as no longer served', () => {
    expect([404, 410].map(gone)).toEqual([true, true]);
  });

  it('never counts another failure as gone, so it stops the audit', () => {
    expect([200, 403, 429, 500].map(gone)).toEqual([false, false, false, false]);
  });
});

describe('retryable', () => {
  it('retries a rate limit, a server error and a 403 that asks for a pause', () => {
    expect([429, 500, 502, 503].map((status) => retryable(status, false))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(retryable(403, true)).toBe(true);
  });

  it('never retries a refusal or a missing archive', () => {
    expect([401, 403, 404, 410].map((status) => retryable(status, false))).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

describe('retryDelaySeconds', () => {
  it('doubles from 2 s, capped at a minute, unless GitHub names a pause', () => {
    expect([1, 2, 3, 9].map((attempt) => retryDelaySeconds(attempt, null))).toEqual([2, 4, 8, 60]);
    expect(retryDelaySeconds(1, 30)).toBe(30);
    expect(retryDelaySeconds(1, 600)).toBe(60);
  });
});
