const allowed = ['PATH', 'HOME'];

export const harnessEnvironment = (
  parent: Record<string, string | undefined>,
): Record<string, string | undefined> =>
  Object.fromEntries(allowed.map((name) => [name, parent[name]]));
