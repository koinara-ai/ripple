// How the go-public audit asks GitHub, read-only by construction: GET calls and GraphQL queries.

// Read-only by construction. `gh api` switches to POST when given -f or -F, so every REST call
// names its method, and keeps its parameters in the path.
export const restCall = (path: string): string[] => ['gh', 'api', '--method', 'GET', path];

// GitHub's answer to a GET: absent only when it is a 404. Any other failure, such as a rate limit
// or the network, stops the audit, because reading it as absent could let an item pass.
export type Answer<T> = { present: true; body: T | null } | { present: false };

export const restAnswer = <T>(
  path: string,
  { exitCode, stdout }: { exitCode: number; stdout: string },
): Answer<T> => {
  if (exitCode === 0) {
    return { present: true, body: stdout === '' ? null : (JSON.parse(stdout) as T) };
  }
  const error = (() => {
    try {
      return JSON.parse(stdout) as { message?: string; status?: string };
    } catch {
      return null;
    }
  })();
  if (error?.status === '404') {
    return { present: false };
  }
  throw new Error(
    `GET ${path} failed: ${error ? `${error.message} (${error.status})` : 'no answer'}`,
  );
};

export const pagedRestCall = (path: string): string[] => [
  'gh',
  'api',
  '--method',
  'GET',
  '--paginate',
  '--slurp',
  path,
];

// GraphQL is always a POST: only a query document goes through. A mutation or subscription anywhere
// in it, or an operationName that could pick one, is refused. `-F` would turn a string such as a
// repository named 2048 into a number, so only numbers take it.
export const graphqlCall = (
  document: string,
  variables: Record<string, string | number | undefined>,
): string[] => {
  if (
    !/^\s*query\b/.test(document) ||
    /\b(?:mutation|subscription)\b/.test(document) ||
    'operationName' in variables
  ) {
    throw new Error('the go-public audit sends only GraphQL queries');
  }
  return [
    'gh',
    'api',
    'graphql',
    '-f',
    `query=${document}`,
    ...Object.entries(variables).flatMap(([name, value]) => {
      if (value === undefined) {
        return [];
      }
      return [typeof value === 'number' ? '-F' : '-f', `${name}=${value}`];
    }),
  ];
};
