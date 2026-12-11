// The repository's own settings as code (issue #54): the rules that read .github/repository.yml,
// read what GitHub holds from gh's answers, compare the two, and plan the `gh api` requests that
// apply the file. The entry file, scripts/settings.ts, only runs gh and prints.
//
// Every request names the declared repository, and a checkout whose gh resolves another one is
// refused, so a sync never reaches a repository the file does not name. Pages is declared, but
// applied and compared only once the repository is public: making the repository public, and
// anything that only makes sense then, waits for its owner's go.

export type WorkflowPermission = 'read' | 'write';

export type PagesSource = 'none' | 'legacy' | 'actions';

export type WorkflowPermissions = {
  readonly defaultPermissions: WorkflowPermission;
  readonly canApprovePullRequestReviews: boolean;
};

export type Settings = {
  readonly repository: string;
  readonly workflowPermissions: WorkflowPermissions;
  readonly pages: { readonly source: 'actions' };
};

// What GitHub holds. A Pages site built from a branch is "legacy", as GitHub's API names it. The
// Pages site of a private repository is not read: it is neither compared nor applied.
export type GitHubState = {
  readonly isPrivate: boolean;
  readonly workflowPermissions: WorkflowPermissions;
  readonly pagesSource: PagesSource | 'not read';
};

export type SettingsReading =
  | { kind: 'settings'; settings: Settings }
  | { kind: 'problems'; problems: string[] };

// One gh call's outcome, as the entry file got it.
export type GhResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

export type GitHubReading =
  | { kind: 'state'; state: GitHubState }
  | { kind: 'failure'; message: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const tableAt = (value: unknown, key: string): Record<string, unknown> => {
  const table = isRecord(value) ? value[key] : undefined;
  return isRecord(table) ? table : {};
};

const describeValue = (value: unknown): string => JSON.stringify(value) ?? String(value);

const joinAsAlternatives = (words: string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;

const findUnknownKeys = (table: Record<string, unknown>, prefix: string, known: string[]) =>
  Object.keys(table)
    .filter((key) => !known.includes(key))
    .map((key) => `unknown key "${prefix}${key}": use ${joinAsAlternatives(known)}`);

const isWorkflowPermission = (value: unknown): value is WorkflowPermission =>
  value === 'read' || value === 'write';

const isRepositoryName = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w.-]+\/[\w.-]+$/.test(value);

export const readSettings = (file: unknown): SettingsReading => {
  const top = isRecord(file) ? file : {};
  const actions = tableAt(file, 'actions');
  const pages = tableAt(file, 'pages');
  const repository = top.repository;
  const defaultPermissions = actions.default_workflow_permissions;
  const canApprove = actions.can_approve_pull_request_reviews;
  const problems = [
    ...(isRepositoryName(repository)
      ? []
      : [`repository must be "<owner>/<name>", not ${describeValue(repository)}`]),
    ...(isWorkflowPermission(defaultPermissions)
      ? []
      : [
          `actions.default_workflow_permissions must be "read" or "write", not ${describeValue(defaultPermissions)}`,
        ]),
    ...(typeof canApprove === 'boolean'
      ? []
      : [
          `actions.can_approve_pull_request_reviews must be true or false, not ${describeValue(canApprove)}`,
        ]),
    ...(pages.source === 'actions'
      ? []
      : [`pages.source must be "actions", not ${describeValue(pages.source)}`]),
    ...findUnknownKeys(top, '', ['repository', 'actions', 'pages']),
    ...findUnknownKeys(actions, 'actions.', [
      'default_workflow_permissions',
      'can_approve_pull_request_reviews',
    ]),
    ...findUnknownKeys(pages, 'pages.', ['source']),
  ];
  if (
    problems.length > 0 ||
    !isRepositoryName(repository) ||
    !isWorkflowPermission(defaultPermissions) ||
    typeof canApprove !== 'boolean'
  ) {
    return { kind: 'problems', problems };
  }
  return {
    kind: 'settings',
    settings: {
      repository,
      workflowPermissions: { defaultPermissions, canApprovePullRequestReviews: canApprove },
      pages: { source: 'actions' },
    },
  };
};

// The gh calls that read GitHub. Every one names the declared repository; `resolved` asks which
// repository gh itself resolves in this checkout. `pages` runs only when readsPages says so.
export const planReadRequests = (settings: Settings) => ({
  resolved: ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'],
  repository: ['api', `repos/${settings.repository}`],
  workflow: ['api', `repos/${settings.repository}/actions/permissions/workflow`],
  pages: ['api', `repos/${settings.repository}/pages`, '--jq', '.build_type'],
});

type ReadRequests = ReturnType<typeof planReadRequests>;

type GitHubAnswers = Record<Exclude<keyof ReadRequests, 'pages'>, GhResult> & {
  readonly pages?: GhResult;
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// Only a public repository's Pages site is read, so a token that may not read Pages still compares
// a private repository's workflow permissions.
export const readsPages = (repositoryAnswer: GhResult): boolean => {
  const repository = parseJson(repositoryAnswer.stdout);
  return isRecord(repository) && repository.private === false;
};

export const describeFailedRequest = (request: readonly string[], result: GhResult): string =>
  `gh ${request.join(' ')} failed: ${result.stderr.trim()}`;

// GitHub's Pages API answers 404 for no site, and names an Actions build "workflow".
export const readPagesSource = (
  result: GhResult,
): { kind: 'source'; source: PagesSource } | { kind: 'failure'; reason: string } => {
  if (result.exitCode !== 0) {
    return result.stderr.includes('HTTP 404')
      ? { kind: 'source', source: 'none' }
      : { kind: 'failure', reason: result.stderr.trim() };
  }
  return { kind: 'source', source: result.stdout.trim() === 'workflow' ? 'actions' : 'legacy' };
};

export const readGitHubState = (settings: Settings, answers: GitHubAnswers): GitHubReading => {
  const requests = planReadRequests(settings);
  const describeCall = (name: keyof ReadRequests) => `gh ${requests[name].join(' ')}`;
  const failed = (['resolved', 'repository', 'workflow'] as const).find(
    (name) => answers[name].exitCode !== 0,
  );
  if (failed !== undefined) {
    return { kind: 'failure', message: describeFailedRequest(requests[failed], answers[failed]) };
  }
  const resolved = answers.resolved.stdout.trim();
  if (resolved !== settings.repository) {
    return {
      kind: 'failure',
      message: `gh resolves ${resolved}, but repository.yml declares ${settings.repository}: run it in a checkout of ${settings.repository}`,
    };
  }
  const notJson = (name: keyof ReadRequests): GitHubReading => ({
    kind: 'failure',
    message: `${describeCall(name)} answered something other than the JSON it expects`,
  });
  const repository = parseJson(answers.repository.stdout);
  if (!isRecord(repository) || typeof repository.private !== 'boolean') {
    return notJson('repository');
  }
  const workflow = parseJson(answers.workflow.stdout);
  if (
    !isRecord(workflow) ||
    !isWorkflowPermission(workflow.default_workflow_permissions) ||
    typeof workflow.can_approve_pull_request_reviews !== 'boolean'
  ) {
    return notJson('workflow');
  }
  const workflowPermissions = {
    defaultPermissions: workflow.default_workflow_permissions,
    canApprovePullRequestReviews: workflow.can_approve_pull_request_reviews,
  };
  if (repository.private) {
    return {
      kind: 'state',
      state: { isPrivate: true, workflowPermissions, pagesSource: 'not read' },
    };
  }
  if (answers.pages === undefined) {
    return { kind: 'failure', message: `${describeCall('pages')} was not run` };
  }
  const pages = readPagesSource(answers.pages);
  if (pages.kind === 'failure') {
    return { kind: 'failure', message: `${describeCall('pages')} failed: ${pages.reason}` };
  }
  return {
    kind: 'state',
    state: { isPrivate: false, workflowPermissions, pagesSource: pages.source },
  };
};

const describeDifference = (key: string, declared: unknown, held: unknown): string[] =>
  declared === held
    ? []
    : [`${key}: the file says ${describeValue(declared)}, GitHub has ${describeValue(held)}`];

export const findDifferences = (
  settings: Settings,
  state: GitHubState,
): { differences: string[]; notes: string[] } => ({
  differences: [
    ...describeDifference(
      'actions.default_workflow_permissions',
      settings.workflowPermissions.defaultPermissions,
      state.workflowPermissions.defaultPermissions,
    ),
    ...describeDifference(
      'actions.can_approve_pull_request_reviews',
      settings.workflowPermissions.canApprovePullRequestReviews,
      state.workflowPermissions.canApprovePullRequestReviews,
    ),
    ...(state.isPrivate
      ? []
      : describeDifference('pages.source', settings.pages.source, state.pagesSource)),
  ],
  notes: state.isPrivate ? ['pages: not compared while the repository is private'] : [],
});

const planPagesRequests = (settings: Settings, state: GitHubState): string[][] => {
  if (state.pagesSource === 'actions') {
    return [];
  }
  const method = state.pagesSource === 'none' ? 'POST' : 'PUT';
  return [
    ['api', '--method', method, `repos/${settings.repository}/pages`, '-f', 'build_type=workflow'],
  ];
};

export const planSyncRequests = (
  settings: Settings,
  state: GitHubState,
): { requests: string[][]; notes: string[] } => ({
  requests: [
    [
      'api',
      '--method',
      'PUT',
      `repos/${settings.repository}/actions/permissions/workflow`,
      '-f',
      `default_workflow_permissions=${settings.workflowPermissions.defaultPermissions}`,
      '-F',
      `can_approve_pull_request_reviews=${settings.workflowPermissions.canApprovePullRequestReviews}`,
    ],
    ...(state.isPrivate ? [] : planPagesRequests(settings, state)),
  ],
  notes: state.isPrivate
    ? ['Pages is skipped until the repository is public: nothing was changed for it.']
    : [],
});

// What diff prints after the differences and notes, and how it exits: 1 on any difference.
export const summarizeDifferences = (
  settings: Settings,
  found: { differences: string[]; notes: string[] },
): { lines: string[]; exitCode: number } => {
  const count = found.differences.length;
  const summary =
    count === 0
      ? `repository settings: ${settings.repository} matches repository.yml`
      : `repository settings: ${count} ${count === 1 ? 'difference' : 'differences'}`;
  return {
    lines: [...found.differences, ...found.notes, summary],
    exitCode: count === 0 ? 0 : 1,
  };
};
