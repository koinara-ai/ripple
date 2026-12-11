const allowed = ['PATH', 'HOME'];

export const harnessEnvironment = (
  parent: Record<string, string | undefined>,
): Record<string, string> =>
  Object.fromEntries(
    allowed.flatMap((name) => {
      const value = parent[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
