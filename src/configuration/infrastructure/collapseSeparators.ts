// The separator of a platform's paths: `/` on macOS and Linux, `\` on Windows.
export type PathSeparator = '/' | '\\';

// The kernel reads a run of `/` as one; Node's dirname does not, and would leave a separator that
// makes lstat follow a link it should see. On macOS and Linux only `/` is collapsed, since a
// backslash is an ordinary character of a name there. On Windows the path is left as written:
// its separators are out of scope here, and collapsing would break a UNC \\server\share prefix.
// The separator is a parameter so that the Windows branch is tested on any platform.
export const collapseSeparators = (path: string, separator: PathSeparator): string =>
  separator === '/' ? path.replace(/\/+/g, '/') : path;
