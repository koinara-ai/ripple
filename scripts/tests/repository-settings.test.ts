import { describe, expect, it } from 'bun:test';
import {
  describeFailedRequest,
  findDifferences,
  type GhResult,
  type GitHubState,
  planReadRequests,
  planSyncRequests,
  readGitHubState,
  readPagesSource,
  readSettings,
  readsPages,
  type Settings,
  summarizeDifferences,
} from '../repository-settings';

const declared: Settings = {
  repository: 'ada/ripple',
  workflowPermissions: { defaultPermissions: 'read', canApprovePullRequestReviews: true },
  pages: { source: 'actions' },
};

const privateMatching: GitHubState = {
  isPrivate: true,
  workflowPermissions: { defaultPermissions: 'read', canApprovePullRequestReviews: true },
  pagesSource: 'not read',
};

const file = {
  repository: 'ada/ripple',
  actions: { default_workflow_permissions: 'read', can_approve_pull_request_reviews: true },
  pages: { source: 'actions' },
};

const answered = (stdout: string): GhResult => ({ exitCode: 0, stdout, stderr: '' });

const failed = (stderr: string): GhResult => ({ exitCode: 1, stdout: '', stderr });

const githubAnswers = {
  resolved: answered('ada/ripple\n'),
  repository: answered('{"private":true}\n'),
  workflow: answered(
    '{"default_workflow_permissions":"read","can_approve_pull_request_reviews":true}\n',
  ),
};

describe('The repository settings file', () => {
  it('reads the repository, the workflow permissions and the Pages source', () => {
    const reading = readSettings(file);

    expect(reading).toEqual({ kind: 'settings', settings: declared });
  });

  it('reads write permissions and no approval of pull requests', () => {
    const reading = readSettings({
      ...file,
      actions: { default_workflow_permissions: 'write', can_approve_pull_request_reviews: false },
    });

    expect(reading).toMatchObject({
      kind: 'settings',
      settings: {
        workflowPermissions: { defaultPermissions: 'write', canApprovePullRequestReviews: false },
      },
    });
  });

  it('names every value it cannot read, unknown keys at every level included', () => {
    const reading = readSettings({
      repository: 'ripple',
      actions: {
        default_workflow_permissions: 'admin',
        can_approve_pull_request_reviews: 'yes',
        allowed_actions: 'selected',
      },
      pages: { source: 'branch', https_enforced: true },
      extra: 1,
    });

    expect(reading).toEqual({
      kind: 'problems',
      problems: [
        'repository must be "<owner>/<name>", not "ripple"',
        'actions.default_workflow_permissions must be "read" or "write", not "admin"',
        'actions.can_approve_pull_request_reviews must be true or false, not "yes"',
        'pages.source must be "actions", not "branch"',
        'unknown key "extra": use repository, actions or pages',
        'unknown key "actions.allowed_actions": use default_workflow_permissions or can_approve_pull_request_reviews',
        'unknown key "pages.https_enforced": use source',
      ],
    });
  });

  it('refuses a repository that is not one owner and one name', () => {
    const readings = ['ada/ripple/extra', 'ada/rip ple', ' ada/ripple'].map((repository) =>
      readSettings({ ...file, repository }),
    );

    expect(readings.map((reading) => reading.kind)).toEqual(['problems', 'problems', 'problems']);
  });

  it('names every missing value of an empty file', () => {
    const reading = readSettings(null);

    expect(reading).toEqual({
      kind: 'problems',
      problems: [
        'repository must be "<owner>/<name>", not undefined',
        'actions.default_workflow_permissions must be "read" or "write", not undefined',
        'actions.can_approve_pull_request_reviews must be true or false, not undefined',
        'pages.source must be "actions", not undefined',
      ],
    });
  });
});

describe('What GitHub holds', () => {
  it('is read from the declared repository, and gh resolves which repository it is in', () => {
    const requests = planReadRequests(declared);

    expect(requests).toEqual({
      resolved: ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'],
      repository: ['api', 'repos/ada/ripple'],
      workflow: ['api', 'repos/ada/ripple/actions/permissions/workflow'],
      pages: ['api', 'repos/ada/ripple/pages', '--jq', '.build_type'],
    });
  });

  it('reads the Pages site only of a public repository', () => {
    const reads = [answered('{"private":true}\n'), answered('{"private":false}\n')].map(readsPages);

    expect(reads).toEqual([false, true]);
  });

  it("reads gh's answers as gh prints them, each ending in a newline, Pages unread while private", () => {
    const reading = readGitHubState(declared, githubAnswers);

    expect(reading).toEqual({ kind: 'state', state: privateMatching });
  });

  it('reads a public repository whose workflows may write and approve nothing', () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      repository: answered('{"private":false}\n'),
      workflow: answered(
        '{"default_workflow_permissions":"write","can_approve_pull_request_reviews":false}\n',
      ),
      pages: answered('workflow\n'),
    });

    expect(reading).toEqual({
      kind: 'state',
      state: {
        isPrivate: false,
        workflowPermissions: { defaultPermissions: 'write', canApprovePullRequestReviews: false },
        pagesSource: 'actions',
      },
    });
  });

  it('refuses a checkout whose gh resolves another repository than the declared one', () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      resolved: answered('owner/other\n'),
    });

    expect(reading).toEqual({
      kind: 'failure',
      message:
        'gh resolves owner/other, but repository.yml declares ada/ripple: run it in a checkout of ada/ripple',
    });
  });

  it("stops at gh's first failure, with its reason", () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      resolved: failed('HTTP 401: Bad credentials\n'),
      workflow: failed('gh: Must have admin rights to Repository. (HTTP 403)\n'),
    });

    expect(reading).toEqual({
      kind: 'failure',
      message:
        'gh repo view --json nameWithOwner --jq .nameWithOwner failed: HTTP 401: Bad credentials',
    });
  });

  it('stops on a failure to read the workflow permissions, with its reason', () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      workflow: failed('gh: Must have admin rights to Repository. (HTTP 403)\n'),
    });

    expect(reading).toEqual({
      kind: 'failure',
      message:
        'gh api repos/ada/ripple/actions/permissions/workflow failed: gh: Must have admin rights to Repository. (HTTP 403)',
    });
  });

  it('stops on a failure to read the declared repository, with its reason', () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      repository: failed('gh: Not Found (HTTP 404)\n'),
    });

    expect(reading).toEqual({
      kind: 'failure',
      message: 'gh api repos/ada/ripple failed: gh: Not Found (HTTP 404)',
    });
  });

  it('stops on a failure to read the Pages site other than a 404, with its reason', () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      repository: answered('{"private":false}'),
      pages: failed('gh: Server Error (HTTP 500)\n'),
    });

    expect(reading).toEqual({
      kind: 'failure',
      message: 'gh api repos/ada/ripple/pages --jq .build_type failed: gh: Server Error (HTTP 500)',
    });
  });

  it("stops when a public repository's Pages site was not read", () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      repository: answered('{"private":false}'),
    });

    expect(reading).toEqual({
      kind: 'failure',
      message: 'gh api repos/ada/ripple/pages --jq .build_type was not run',
    });
  });

  it('stops on a repository answer that holds no private flag', () => {
    const reading = readGitHubState(declared, { ...githubAnswers, repository: answered('{}') });

    expect(reading).toEqual({
      kind: 'failure',
      message: 'gh api repos/ada/ripple answered something other than the JSON it expects',
    });
  });

  it('stops on a repository answer that is not JSON', () => {
    const reading = readGitHubState(declared, { ...githubAnswers, repository: answered('<html>') });

    expect(reading).toEqual({
      kind: 'failure',
      message: 'gh api repos/ada/ripple answered something other than the JSON it expects',
    });
  });

  it('stops on a workflow answer that is not the JSON it expects', () => {
    const answers = ['<html>', '[]', '{"default_workflow_permissions":"read"}'].map((stdout) =>
      readGitHubState(declared, { ...githubAnswers, workflow: answered(stdout) }),
    );

    expect(answers.map((reading) => reading.kind)).toEqual(['failure', 'failure', 'failure']);
  });

  it('stops on a workflow answer with a permission it does not know', () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      workflow: answered(
        '{"default_workflow_permissions":"admin","can_approve_pull_request_reviews":true}',
      ),
    });

    expect(reading).toEqual({
      kind: 'failure',
      message:
        'gh api repos/ada/ripple/actions/permissions/workflow answered something other than the JSON it expects',
    });
  });

  it('stops on a workflow answer whose approval is not true or false', () => {
    const reading = readGitHubState(declared, {
      ...githubAnswers,
      workflow: answered(
        '{"default_workflow_permissions":"read","can_approve_pull_request_reviews":"yes"}',
      ),
    });

    expect(reading.kind).toBe('failure');
  });
});

describe("GitHub's Pages site, in the file's terms", () => {
  it('is none when GitHub answers 404 for the Pages site', () => {
    const source = readPagesSource(failed('gh: Not Found (HTTP 404)'));

    expect(source).toEqual({ kind: 'source', source: 'none' });
  });

  it('is actions for a workflow build, as gh prints it', () => {
    const source = readPagesSource(answered('workflow\n'));

    expect(source).toEqual({ kind: 'source', source: 'actions' });
  });

  it('reads any build other than a workflow as legacy', () => {
    const sources = ['legacy', 'null', ''].map((buildType) => readPagesSource(answered(buildType)));

    expect(sources).toEqual([
      { kind: 'source', source: 'legacy' },
      { kind: 'source', source: 'legacy' },
      { kind: 'source', source: 'legacy' },
    ]);
  });

  it('stops on any other failure to read the Pages site', () => {
    const source = readPagesSource(failed('gh: Server Error (HTTP 500)'));

    expect(source).toEqual({ kind: 'failure', reason: 'gh: Server Error (HTTP 500)' });
  });
});

describe('The differences between the file and GitHub', () => {
  it('finds none once a public repository builds Pages with GitHub Actions', () => {
    const found = findDifferences(declared, {
      ...privateMatching,
      isPrivate: false,
      pagesSource: 'actions',
    });

    expect(found).toEqual({ differences: [], notes: [] });
  });

  it('names each workflow permission GitHub holds differently', () => {
    const found = findDifferences(declared, {
      ...privateMatching,
      workflowPermissions: { defaultPermissions: 'write', canApprovePullRequestReviews: false },
    });

    expect(found.differences).toEqual([
      'actions.default_workflow_permissions: the file says "read", GitHub has "write"',
      'actions.can_approve_pull_request_reviews: the file says true, GitHub has false',
    ]);
  });

  it('notes that Pages was not compared while the repository is private', () => {
    const found = findDifferences(declared, privateMatching);

    expect(found).toEqual({
      differences: [],
      notes: ['pages: not compared while the repository is private'],
    });
  });

  it('names a Pages source that differs once the repository is public', () => {
    const found = findDifferences(declared, {
      ...privateMatching,
      isPrivate: false,
      pagesSource: 'none',
    });

    expect(found).toEqual({
      differences: ['pages.source: the file says "actions", GitHub has "none"'],
      notes: [],
    });
  });
});

describe('What a sync asks GitHub', () => {
  it('sets the workflow permissions, and skips Pages while the repository is private', () => {
    const sync = planSyncRequests(declared, privateMatching);

    expect(sync).toEqual({
      requests: [
        [
          'api',
          '--method',
          'PUT',
          'repos/ada/ripple/actions/permissions/workflow',
          '-f',
          'default_workflow_permissions=read',
          '-F',
          'can_approve_pull_request_reviews=true',
        ],
      ],
      notes: ['Pages is skipped until the repository is public: nothing was changed for it.'],
    });
  });

  it('creates the Pages site of a public repository that has none, built by GitHub Actions', () => {
    const sync = planSyncRequests(declared, {
      ...privateMatching,
      isPrivate: false,
      pagesSource: 'none',
    });

    expect(sync.requests.at(-1)).toEqual([
      'api',
      '--method',
      'POST',
      'repos/ada/ripple/pages',
      '-f',
      'build_type=workflow',
    ]);
  });

  it('switches the Pages site of a public repository to GitHub Actions', () => {
    const sync = planSyncRequests(declared, {
      ...privateMatching,
      isPrivate: false,
      pagesSource: 'legacy',
    });

    expect(sync.requests.at(-1)).toEqual([
      'api',
      '--method',
      'PUT',
      'repos/ada/ripple/pages',
      '-f',
      'build_type=workflow',
    ]);
  });

  it('asks nothing of Pages when a public repository already builds it with GitHub Actions', () => {
    const sync = planSyncRequests(declared, {
      ...privateMatching,
      isPrivate: false,
      pagesSource: 'actions',
    });

    expect([sync.requests.length, sync.notes]).toEqual([1, []]);
  });
});

describe('What a diff and a sync say', () => {
  it('sums up no difference as a match, with exit 0', () => {
    const summary = summarizeDifferences(declared, { differences: [], notes: ['a note'] });

    expect(summary).toEqual({
      lines: ['a note', 'repository settings: ada/ripple matches repository.yml'],
      exitCode: 0,
    });
  });

  it('sums up one difference in the singular, and several in the plural, with exit 1', () => {
    const summaries = [['one'], ['one', 'two']].map((differences) =>
      summarizeDifferences(declared, { differences, notes: [] }),
    );

    expect(summaries).toEqual([
      { lines: ['one', 'repository settings: 1 difference'], exitCode: 1 },
      { lines: ['one', 'two', 'repository settings: 2 differences'], exitCode: 1 },
    ]);
  });

  it('describes a request that failed, with its reason', () => {
    const description = describeFailedRequest(
      ['api', '--method', 'PUT', 'repos/ada/ripple/pages'],
      failed('gh: Forbidden (HTTP 403)\n'),
    );

    expect(description).toBe(
      'gh api --method PUT repos/ada/ripple/pages failed: gh: Forbidden (HTTP 403)',
    );
  });
});
