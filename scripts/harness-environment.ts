const allowed = ['PATH', 'HOME', 'LANG', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'TMPDIR', 'TZ'];

const isAllowed = (name: string): boolean => allowed.includes(name) || name.startsWith('LC_');

export const harnessEnvironment = (
  parent: Record<string, string | undefined>,
  overrides: Record<string, string> = {},
): Record<string, string> => ({
  ...Object.fromEntries(
    Object.entries(parent).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && isAllowed(entry[0]),
    ),
  ),
  ...overrides,
});
