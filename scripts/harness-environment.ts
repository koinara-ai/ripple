export const harnessEnvironment = (
  parent: Record<string, string | undefined>,
): Record<string, string | undefined> => ({
  ...parent,
});
