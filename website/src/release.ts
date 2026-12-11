import rootPackage from '../../package.json';

// A version that is not plain major.minor.patch fails the build, so the banner never guesses.
const parseVersion = (version: string) => {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (match === null) {
    throw new Error(`The root package.json version "${version}" is not major.minor.patch.`);
  }
  const [, major = '', minor = ''] = match;
  return { major, minor };
};

// Before 1.0, tools and commands may still change.
export const isEarlyRelease = (version: string) => parseVersion(version).major === '0';

export const findReleaseLine = (version: string) => {
  const { major, minor } = parseVersion(version);
  return `${major}.${minor}`;
};

// The version on main, which release-please bumps when it cuts a release: true of main from the
// release PR's merge, before the release is published, so only the early-release banner reads it.
export const mainVersion: string = rootPackage.version;
