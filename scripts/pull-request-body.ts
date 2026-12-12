// Checks a pull request body, public once the repository is, for text that must stay private.
//   bun scripts/pull-request-body.ts --body <text>
import { createHash } from 'node:crypto';
import gitleaks from '../.gitleaks.toml';

type Rule = { id: string; regex: string; allowlists?: { regexes: string[] }[] };

const rule = (id: string): Rule => {
  const found = (gitleaks.rules as Rule[]).find((candidate) => candidate.id === id);
  if (!found) {
    throw new Error(`.gitleaks.toml has no rule ${id}`);
  }
  return found;
};

// The repository's own rule, so a body and a commit refuse the same home paths.
const homePath = rule('personal-home-path');
const homePathAllowed = (homePath.allowlists ?? []).flatMap((list) =>
  list.regexes.map((regex) => new RegExp(regex)),
);
const holdsHomePath = (text: string): boolean =>
  [...text.matchAll(new RegExp(homePath.regex, 'g'))].some(
    ([match]) => !homePathAllowed.some((allowed) => allowed.test(match)),
  );

// The SHA-256 of the private repository's lowercase name: the check must not name it itself.
const privateRepositoryHash = '51c4bb0b7c2ceea239762c15b7e3808d8bf3d43fe9cca77e4b22ab8ca9e81e52';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

// Repository names are made of these characters, so a URL or a name#n reference splits around it.
const words = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9._-]+/)
    .map((word) => word.replace(/\.+$/, '').replace(/\.git$/, ''));

// Shared with the go-public audit, which runs it over every text GitHub shows and serves.
export const namesPrivateRepository = (
  text: string,
  privateHash: string = privateRepositoryHash,
): boolean => [...new Set(words(text))].some((word) => sha256(word) === privateHash);

export const pullRequestBodyProblems = (
  body: string,
  privateHash: string = privateRepositoryHash,
): string[] => [
  ...(namesPrivateRepository(body, privateHash) ? ['the body names a private repository'] : []),
  ...(holdsHomePath(body)
    ? ['the body holds a home path (the personal-home-path rule of .gitleaks.toml)']
    : []),
];

if (import.meta.main) {
  const [mode, body] = Bun.argv.slice(2);
  if (mode !== '--body' || body === undefined) {
    console.error('usage: bun scripts/pull-request-body.ts --body <text>');
    process.exit(2);
  }
  // Only what was found, never the text itself: CI logs are public once the repository is.
  const problems = pullRequestBodyProblems(body);
  for (const problem of problems) {
    console.error(`pull request body: ${problem}: edit the body, and the check runs again`);
  }
  process.exit(problems.length > 0 ? 1 : 0);
}
