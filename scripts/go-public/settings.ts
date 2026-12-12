// The repository's settings (items 5 to 7 of the go-public audit), and what only a public
// repository can prove (items 8 to 13).
import type { Answer } from './github';
import { type Item, judged } from './report';

// The repository's settings as GET /repos/{owner}/{repo} answers them.
export type RepositorySettings = {
  has_discussions: boolean;
  has_wiki: boolean;
  allow_squash_merge: boolean;
  allow_merge_commit: boolean;
  allow_rebase_merge: boolean;
};

const expectedSetting = (
  settings: RepositorySettings,
  name: keyof RepositorySettings,
  expected: boolean,
): string[] =>
  settings[name] === expected
    ? []
    : [`${name} is ${settings[name]}: turn it ${expected ? 'on' : 'off'} in Settings > General`];

// Discussions stay off (issue #58: ideas go through the Idea form), the wiki stays off (the docs
// live on the site, and a wiki would go public unscanned), and merges are squash only.
export const settingsItems = (settings: RepositorySettings): Item[] => [
  judged('Discussions stay off', expectedSetting(settings, 'has_discussions', false)),
  judged('The wiki stays off', expectedSetting(settings, 'has_wiki', false)),
  judged('Merges are squash only', [
    ...expectedSetting(settings, 'allow_squash_merge', true),
    ...expectedSetting(settings, 'allow_merge_commit', false),
    ...expectedSetting(settings, 'allow_rebase_merge', false),
  ]),
];

// A ruleset in the import format (.github/rulesets/main.json), or as GitHub answers it.
export type Ruleset = {
  target?: string;
  enforcement?: string;
  bypass_actors?: unknown[];
  conditions?: { ref_name?: { include?: string[]; exclude?: string[] } };
  rules?: { type: string; parameters?: Record<string, unknown> }[];
};

// One spelling per value: object keys and array items sorted, so order never counts as a difference.
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).sort().join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, each]) => `${JSON.stringify(key)}:${canonical(each)}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

const targetsDefaultBranch = (ruleset: Ruleset): boolean =>
  ruleset.enforcement === 'active' &&
  (ruleset.conditions?.ref_name?.include ?? []).includes('~DEFAULT_BRANCH');

// Each declared parameter must hold its value live; GitHub may answer with more parameters.
const ruleProblems = (declared: Ruleset, live: Ruleset): string[] => {
  const liveRules = new Map((live.rules ?? []).map((rule) => [rule.type, rule]));
  const declaredTypes = new Set((declared.rules ?? []).map(({ type }) => type));
  return [
    ...(declared.rules ?? []).flatMap(({ type, parameters = {} }) => {
      const found = liveRules.get(type);
      if (found === undefined) {
        return [`rule ${type} is missing`];
      }
      return Object.entries(parameters)
        .filter(([name, value]) => canonical(found.parameters?.[name]) !== canonical(value))
        .map(([name]) => `rule ${type}: ${name} differs`);
    }),
    ...[...liveRules.keys()]
      .filter((type) => !declaredTypes.has(type))
      .map((type) => `rule ${type} is not declared`),
  ];
};

// GitHub returns bypass_actors only to someone who can edit the ruleset: an answer without them says
// nothing about who may bypass it.
const rulesetDifferences = (declared: Ruleset, live: Ruleset): string[] => [
  ...(live.bypass_actors === undefined
    ? ['bypass actors not returned: run the audit as an admin']
    : []),
  ...(['target', 'bypass_actors', 'conditions'] as const)
    .filter((field) => !(field === 'bypass_actors' && live.bypass_actors === undefined))
    .filter((field) => canonical(live[field] ?? []) !== canonical(declared[field] ?? []))
    .map((field) => `${field} differs`),
  ...ruleProblems(declared, live),
];

// main is protected as .github/rulesets/main.json declares when an active ruleset on the default
// branch holds the same rules; otherwise the differences of the closest one.
export const rulesetProblems = (declared: Ruleset, live: Ruleset[]): string[] => {
  const candidates = live
    .filter(targetsDefaultBranch)
    .map((ruleset) => rulesetDifferences(declared, ruleset))
    .sort((a, b) => a.length - b.length);
  return (
    candidates[0] ?? [
      'no active ruleset targets the default branch: import .github/rulesets/main.json',
    ]
  );
};

// Every image the README shows, each once, as the URL a reader who is not signed in fetches.
// Relative paths resolve against the raw files of the default branch, as GitHub shows them.
export const readmeImages = (readme: string, repository: string, branch: string): string[] => {
  const base = `https://raw.githubusercontent.com/${repository}/${branch}/`;
  const imageSource = /<img\b[^>]*?\bsrc="([^"]+)"/g;
  const sourceSet = /\bsrcset="([^"]+)"/g;
  const markdownImage = /!\[[^\]]*\]\(([^)\s]+)/g;
  const sources = [
    ...[...readme.matchAll(imageSource)].map(([, src = '']) => src),
    ...[...readme.matchAll(sourceSet)].flatMap(([, set = '']) =>
      set.split(',').map((candidate) => candidate.trim().split(/\s+/)[0] ?? ''),
    ),
    ...[...readme.matchAll(markdownImage)].map(([, src = '']) => src),
  ];
  return [...new Set(sources.filter((src) => src !== '').map((src) => new URL(src, base).href))];
};

const afterSwitchTitles = {
  repository: 'The repository is public',
  vulnerabilityReporting: 'Private vulnerability reporting is on',
  pages: 'The docs site is live',
  readme: "The README's images load without signing in",
  ruleset: 'main is protected as .github/rulesets/main.json declares',
  recommended: 'Recommended: secret scanning, push protection and Dependabot alerts are on',
};

export const pendingItems = (): Item[] => [
  {
    title: afterSwitchTitles.repository,
    status: 'PENDING',
    details: ['only the owner switches it'],
  },
  ...Object.values(afterSwitchTitles)
    .slice(1)
    .map((title) => ({
      title,
      status: 'PENDING' as const,
      details: ['checked once the repository is public'],
    })),
];

export const publicItem = (): Item => judged(afterSwitchTitles.repository, []);

// SECURITY.md sends reporters to private vulnerability reporting, so it must be on.
export const vulnerabilityReportingItem = (answer: Answer<{ enabled?: boolean }>): Item =>
  judged(
    afterSwitchTitles.vulnerabilityReporting,
    answer.present && answer.body?.enabled
      ? []
      : ['turn it on in Settings > Advanced Security, so SECURITY.md works'],
  );

// security_and_analysis as GET /repos/{owner}/{repo} answers it; null while the repository is private.
export type SecurityAndAnalysis = Record<string, { status?: string } | undefined> | null;

// Free for public repositories and recommended, never required: at worst pending, never a failure.
// GET /vulnerability-alerts answers 204 when Dependabot alerts are on, and 404 when they are off.
export const recommendedItem = (
  security: SecurityAndAnalysis,
  vulnerabilityAlerts: Answer<unknown>,
): Item => {
  const off = [
    ...['secret_scanning', 'secret_scanning_push_protection'].filter(
      (feature) => security?.[feature]?.status !== 'enabled',
    ),
    ...(vulnerabilityAlerts.present ? [] : ['Dependabot alerts']),
  ];
  return off.length === 0
    ? judged(afterSwitchTitles.recommended, [])
    : {
        title: afterSwitchTitles.recommended,
        status: 'PENDING',
        details: [
          `recommended, free for public repositories: turn on ${off.join(' and ')} in Settings > Advanced Security`,
        ],
      };
};

export const readmeItem = (statuses: (readonly [string, number])[]): Item =>
  judged(
    afterSwitchTitles.readme,
    statuses
      .filter(([, status]) => status !== 200)
      .map(([url, status]) => `${url} answers ${status}`),
    ["the visual check in GitHub's mobile app is still the owner's"],
  );

export const rulesetItem = (declared: Ruleset, live: Ruleset[]): Item =>
  judged(afterSwitchTitles.ruleset, rulesetProblems(declared, live));

export type Pages = { build_type?: string; html_url?: string };

// The issue chooser's Documentation link, which the docs site must answer at.
export const chooserDocumentation = (config: string): string | undefined =>
  /name: Documentation\s+url: (\S+)/.exec(config)?.[1];

// The docs site is built by its workflow, and answers, signed out, at the issue chooser's link.
export const pagesProblems = (
  pages: Pages | null,
  status: number | null,
  chooser: string | undefined,
): string[] => {
  if (pages === null) {
    return ['GET /pages answers nothing: set Settings > Pages > Source to GitHub Actions'];
  }
  if (pages.html_url === undefined) {
    return ['GitHub answers the site without an address'];
  }
  if (chooser === undefined) {
    return [
      'the issue chooser has no Documentation link: add it to .github/ISSUE_TEMPLATE/config.yml',
    ];
  }
  return [
    ...(pages.build_type === 'workflow'
      ? []
      : [`build_type is ${pages.build_type}: set Settings > Pages > Source to GitHub Actions`]),
    ...(pages.html_url === chooser
      ? []
      : [
          `the site is ${pages.html_url}, but the issue chooser's Documentation link is ${chooser}`,
        ]),
    ...(status === 200 ? [] : [`${pages.html_url} answers ${status} without signing in`]),
  ];
};

export const pagesItem = (
  pages: Pages | null,
  status: number | null,
  chooser: string | undefined,
): Item => judged(afterSwitchTitles.pages, pagesProblems(pages, status, chooser));

// A ruleset listed and deleted before its read answers 404: it protects nothing.
export const liveRulesets = (answers: Answer<Ruleset>[]): Ruleset[] =>
  answers.flatMap((answer) => (answer.present && answer.body ? [answer.body] : []));

// The site's status is fetched only when GitHub gives it an address.
export const siteAddress = (pages: Answer<Pages>): string | undefined =>
  pages.present ? (pages.body?.html_url ?? undefined) : undefined;
