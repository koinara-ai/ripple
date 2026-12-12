// gitleaks ignores unknown keys in an allowlist, so a misspelt one silently widens it: `rules =`
// once silenced every rule (issue #266). These are the keys its configuration documents.
const ruleKeys = [
  'description',
  'condition',
  'commits',
  'paths',
  'regexTarget',
  'regexes',
  'stopwords',
];
const globalKeys = [...ruleKeys, 'targetRules'];

type Table = Record<string, unknown>;

const unknownKeys = (allowlists: unknown, known: string[], at: string): string[] =>
  ((allowlists ?? []) as Table[]).flatMap((allowlist, index) =>
    Object.keys(allowlist)
      .filter((key) => !known.includes(key))
      .map((key) => `${at}[${index}].${key}`),
  );

export const unknownAllowlistKeys = (configText: string): string[] => {
  const config = Bun.TOML.parse(configText) as { allowlists?: Table[]; rules?: Table[] };
  return [
    ...unknownKeys(config.allowlists, globalKeys, 'allowlists'),
    ...(config.rules ?? []).flatMap((rule, index) =>
      unknownKeys(rule.allowlists, ruleKeys, `rules[${index}].allowlists`),
    ),
  ];
};
