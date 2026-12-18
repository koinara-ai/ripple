// Run evidence under docs/evidence/ is public: no operator home path, user or host name, temp path,
// token or real email may stay in it (issue #14). gitleaks finds tokens, not machine paths. The
// operator is given, never read here: the entry file reads it once.

export type Operator = { home: string; user: string; host: string };

const escapeText = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A name shorter than this would match inside ordinary words.
const shortestName = 3;
const placeholderEmail = /^noreply@|[@.](example\.(com|org|net)|invalid|test|localhost)$/i;
const pathEnd = '[^\\s"\'`)]*';

type Rule = { label: string; hint: string; pattern: RegExp; allowed?: (match: string) => boolean };

// Order matters: a user name inside a home path is reported once, with the path.
const rulesOf = ({ home, user, host }: Operator): Rule[] => [
  {
    label: 'home path',
    hint: 'show it as ~',
    pattern: new RegExp(`/(?:Users|home)/[^\\s/"'\`)]+${pathEnd}`, 'g'),
  },
  ...(home.length > 1
    ? [
        {
          label: 'home path',
          hint: 'show it as ~',
          pattern: new RegExp(escapeText(home) + pathEnd, 'g'),
        },
      ]
    : []),
  {
    label: 'temp path',
    hint: 'show only the file name',
    pattern: new RegExp(`/(?:var/folders|private|tmp)/${pathEnd}`, 'g'),
  },
  { label: 'token', hint: 'redact it', pattern: /rp[lo]_[A-Za-z0-9_-]{8,}/g },
  {
    label: 'email',
    hint: 'use an example.com address',
    pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    allowed: (match) => placeholderEmail.test(match),
  },
  ...(user.length >= shortestName
    ? [
        {
          label: 'user name',
          hint: 'drop it',
          pattern: new RegExp(`(?<![\\w-])${escapeText(user)}(?![\\w-])`, 'gi'),
        },
      ]
    : []),
  ...(host.length >= shortestName
    ? [{ label: 'host name', hint: 'drop it', pattern: new RegExp(escapeText(host), 'gi') }]
    : []),
];

export const evidenceProblems = (path: string, content: string, operator: Operator): string[] => {
  const rules = rulesOf(operator);
  return content.split('\n').flatMap((text, index) => {
    let line = text;
    return rules.flatMap(({ label, hint, pattern, allowed }) =>
      [...line.matchAll(pattern)]
        .filter(([match]) => !allowed?.(match))
        .map(([match]) => {
          line = line.replace(match, ' '.repeat(match.length));
          return `${path}:${index + 1}: ${label} "${match}": ${hint}`;
        }),
    );
  });
};
