import { describe, expect, it } from 'bun:test';
import declared from '../../../.github/rulesets/main.json';
import {
  chooserDocumentation,
  liveRulesets,
  pagesProblems,
  pendingItems,
  publicItem,
  type Ruleset,
  readmeImages,
  readmeItem,
  recommendedItem,
  rulesetItem,
  rulesetProblems,
  settingsItems,
  siteAddress,
  vulnerabilityReportingItem,
} from '../../go-public/settings';

describe('settingsItems', () => {
  const item = (title: string, settings: Parameters<typeof settingsItems>[0]) =>
    settingsItems(settings).find((each) => each.title === title);

  const settings = {
    has_discussions: false,
    has_wiki: false,
    allow_squash_merge: true,
    allow_merge_commit: false,
    allow_rebase_merge: false,
  };

  it('passes while Discussions are off', () => {
    const discussions = item('Discussions stay off', settings);

    expect(discussions).toEqual({ title: 'Discussions stay off', status: 'PASS', details: [] });
  });

  it('passes while the wiki is off', () => {
    const wiki = item('The wiki stays off', settings);

    expect(wiki).toEqual({ title: 'The wiki stays off', status: 'PASS', details: [] });
  });

  it('fails while the wiki is on', () => {
    const wiki = item('The wiki stays off', { ...settings, has_wiki: true });

    expect(wiki?.details).toEqual(['has_wiki is true: turn it off in Settings > General']);
  });

  it('fails while Discussions are on', () => {
    const discussions = item('Discussions stay off', { ...settings, has_discussions: true });

    expect(discussions?.details).toEqual([
      'has_discussions is true: turn it off in Settings > General',
    ]);
  });

  it('passes squash-only merges', () => {
    const merges = item('Merges are squash only', settings);

    expect(merges).toEqual({ title: 'Merges are squash only', status: 'PASS', details: [] });
  });

  it('asks to turn squash merging on when it is off', () => {
    const merges = item('Merges are squash only', { ...settings, allow_squash_merge: false });

    expect(merges?.details).toEqual([
      'allow_squash_merge is false: turn it on in Settings > General',
    ]);
  });

  it('asks to turn merge commits off when they are on', () => {
    const merges = item('Merges are squash only', { ...settings, allow_merge_commit: true });

    expect(merges?.details).toEqual([
      'allow_merge_commit is true: turn it off in Settings > General',
    ]);
  });

  it('asks to turn rebase merging off when it is on', () => {
    const merges = item('Merges are squash only', { ...settings, allow_rebase_merge: true });

    expect(merges).toEqual({
      title: 'Merges are squash only',
      status: 'FAIL',
      details: ['allow_rebase_merge is true: turn it off in Settings > General'],
    });
  });
});

describe('rulesetProblems', () => {
  const small = (): Ruleset => ({
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules: [
      { type: 'deletion' },
      {
        type: 'required_status_checks',
        parameters: {
          required_status_checks: [
            { context: 'validate', integration_id: 15368 },
            { context: 'secrets', integration_id: 15368 },
          ],
        },
      },
    ],
  });
  const nothingOnMain =
    'no active ruleset targets the default branch: import .github/rulesets/main.json';

  it('accepts a live ruleset that declares the same, whatever fields GitHub adds', () => {
    const githubFields = { id: 1, source: 'ada/ripple' };
    const live = { ...structuredClone(declared), ...githubFields };

    const problems = rulesetProblems(declared, [live]);

    expect(problems).toEqual([]);
  });

  it('names a declared rule the live ruleset lacks', () => {
    const live = { ...small(), rules: (small().rules ?? []).slice(1) };

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual(['rule deletion is missing']);
  });

  it('names a rule parameter that differs', () => {
    const checks = { required_status_checks: [{ context: 'validate', integration_id: 15368 }] };
    const live = {
      ...small(),
      rules: [{ type: 'deletion' }, { type: 'required_status_checks', parameters: checks }],
    };

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual(['rule required_status_checks: required_status_checks differs']);
  });

  it('names a live rule that is not declared', () => {
    const live = { ...small(), rules: [...(small().rules ?? []), { type: 'required_signatures' }] };

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual(['rule required_signatures is not declared']);
  });

  it('ignores the order of status checks', () => {
    const live = structuredClone(small());
    const checks = live.rules?.[1]?.parameters?.required_status_checks as unknown[];
    checks.reverse();

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual([]);
  });

  it('names a bypass actor the declared ruleset does not have', () => {
    const live = { ...small(), bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole' }] };

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual(['bypass_actors differs']);
  });

  it('names a different target', () => {
    const live = { ...small(), target: 'tag' };

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual(['target differs']);
  });

  it('names conditions that exclude what the declared ruleset protects', () => {
    const live = {
      ...small(),
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: ['refs/heads/main'] } },
    };

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual(['conditions differs']);
  });

  it('asks for the ruleset when none targets the default branch', () => {
    const live = {
      ...small(),
      conditions: { ref_name: { include: ['refs/heads/x'], exclude: [] } },
    };

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual([nothingOnMain]);
  });

  it('ignores a ruleset that is not active', () => {
    const live = { ...small(), enforcement: 'disabled' };

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual([nothingOnMain]);
  });

  it('reports the closest of several rulesets on the default branch', () => {
    const far = { ...small(), target: 'tag', rules: [] };
    const close = { ...small(), target: 'tag' };

    const problems = rulesetProblems(small(), [far, close]);

    expect(problems).toEqual(['target differs']);
  });

  it('names bypass actors GitHub did not return, rather than read them as none', () => {
    const { bypass_actors: _hidden, ...live } = small();

    const problems = rulesetProblems(small(), [live]);

    expect(problems).toEqual(['bypass actors not returned: run the audit as an admin']);
  });

  it("ignores the order of a parameter's keys", () => {
    const declaredChecks = { type: 'pull_request', parameters: { rules: { a: 1, b: 2 } } };
    const liveChecks = { type: 'pull_request', parameters: { rules: { b: 2, a: 1 } } };

    const problems = rulesetProblems({ ...small(), rules: [declaredChecks] }, [
      { ...small(), rules: [liveChecks] },
    ]);

    expect(problems).toEqual([]);
  });

  it('accepts a live rule holding more parameters than declared', () => {
    const declaredRule = {
      type: 'pull_request',
      parameters: { allowed_merge_methods: ['squash'] },
    };
    const liveRule = {
      type: 'pull_request',
      parameters: { allowed_merge_methods: ['squash'], required_reviewers: [] },
    };

    const problems = rulesetProblems({ ...small(), rules: [declaredRule] }, [
      { ...small(), rules: [liveRule] },
    ]);

    expect(problems).toEqual([]);
  });
});

describe('readmeImages', () => {
  it('lists every image source and srcset entry, with relative paths resolved', () => {
    const readme = [
      '<picture>',
      '  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg 1x, docs/logo-dark-2x.png 2x">',
      '  <img alt="Ripple" src="./docs/logo.svg" width="120">',
      '</picture>',
      '![Badge](https://img.shields.io/badge/x-y-blue) and [a link](docs/x.md)',
    ].join('\n');

    const images = readmeImages(readme, 'ada/ripple', 'main');

    expect(images).toEqual([
      'https://raw.githubusercontent.com/ada/ripple/main/docs/logo.svg',
      'https://raw.githubusercontent.com/ada/ripple/main/docs/logo-dark.svg',
      'https://raw.githubusercontent.com/ada/ripple/main/docs/logo-dark-2x.png',
      'https://img.shields.io/badge/x-y-blue',
    ]);
  });

  it('lists an image shown twice once', () => {
    const readme = '<img src="docs/a.svg"> ![A](docs/a.svg)';

    const images = readmeImages(readme, 'ada/ripple', 'main');

    expect(images).toEqual(['https://raw.githubusercontent.com/ada/ripple/main/docs/a.svg']);
  });

  it('skips an empty srcset candidate', () => {
    const images = readmeImages('<source srcset="docs/a.svg 1x, ">', 'ada/ripple', 'main');

    expect(images).toEqual(['https://raw.githubusercontent.com/ada/ripple/main/docs/a.svg']);
  });

  it('resolves relative paths against the default branch it is given', () => {
    const images = readmeImages('<img src="docs/a.svg">', 'ada/ripple', 'trunk');

    expect(images).toEqual(['https://raw.githubusercontent.com/ada/ripple/trunk/docs/a.svg']);
  });
});

describe('pendingItems', () => {
  it('lists what only a public repository can prove, each pending with its reason', () => {
    const items = pendingItems();

    expect(items.map(({ title, status }) => `${status} ${title}`)).toEqual([
      'PENDING The repository is public',
      'PENDING Private vulnerability reporting is on',
      'PENDING The docs site is live',
      "PENDING The README's images load without signing in",
      'PENDING main is protected as .github/rulesets/main.json declares',
      'PENDING Recommended: secret scanning, push protection and Dependabot alerts are on',
    ]);
  });

  it('says the switch is the owner’s', () => {
    const [repository] = pendingItems();

    expect(repository?.details).toEqual(['only the owner switches it']);
  });
});

describe('publicItem', () => {
  it('passes once the repository is public', () => {
    const item = publicItem();

    expect(item).toEqual({ title: 'The repository is public', status: 'PASS', details: [] });
  });
});

describe('vulnerabilityReportingItem', () => {
  it('passes when private vulnerability reporting is enabled', () => {
    const item = vulnerabilityReportingItem({ present: true, body: { enabled: true } });

    expect(item.status).toBe('PASS');
  });

  it('fails when it is off, so SECURITY.md would point nowhere', () => {
    const item = vulnerabilityReportingItem({ present: true, body: { enabled: false } });

    expect(item.details).toEqual([
      'turn it on in Settings > Advanced Security, so SECURITY.md works',
    ]);
  });

  it('fails when GitHub does not know it', () => {
    const item = vulnerabilityReportingItem({ present: false });

    expect(item.status).toBe('FAIL');
  });
});

describe('recommendedItem', () => {
  const on = {
    secret_scanning: { status: 'enabled' },
    secret_scanning_push_protection: { status: 'enabled' },
  };

  it('passes when secret scanning, push protection and Dependabot alerts are on', () => {
    const item = recommendedItem(on, { present: true, body: null });

    expect(item).toEqual({
      title: 'Recommended: secret scanning, push protection and Dependabot alerts are on',
      status: 'PASS',
      details: [],
    });
  });

  it('stays pending, never failing, while one is off', () => {
    const off = { ...on, secret_scanning_push_protection: { status: 'disabled' } };

    const item = recommendedItem(off, { present: false });

    expect(item).toEqual({
      title: 'Recommended: secret scanning, push protection and Dependabot alerts are on',
      status: 'PENDING',
      details: [
        'recommended, free for public repositories: turn on secret_scanning_push_protection and Dependabot alerts in Settings > Advanced Security',
      ],
    });
  });

  it('lists secret scanning as off when GitHub answers no security settings', () => {
    const item = recommendedItem(null, { present: true, body: null });

    expect(item.details).toEqual([
      'recommended, free for public repositories: turn on secret_scanning and secret_scanning_push_protection in Settings > Advanced Security',
    ]);
  });
});

describe('pagesProblems', () => {
  const chooser = 'https://ada.github.io/ripple/';
  const site = { build_type: 'workflow', html_url: chooser };

  it('accepts a site built by a workflow that answers at the chooser link', () => {
    const problems = pagesProblems(site, 200, chooser);

    expect(problems).toEqual([]);
  });

  it('asks for the site when GitHub has none', () => {
    const problems = pagesProblems(null, null, chooser);

    expect(problems).toEqual([
      'GET /pages answers nothing: set Settings > Pages > Source to GitHub Actions',
    ]);
  });

  it('names a site built otherwise than by its workflow', () => {
    const problems = pagesProblems({ ...site, build_type: 'legacy' }, 200, chooser);

    expect(problems).toEqual([
      'build_type is legacy: set Settings > Pages > Source to GitHub Actions',
    ]);
  });

  it("names a site elsewhere than the chooser's Documentation link", () => {
    const problems = pagesProblems(
      { ...site, html_url: 'https://ada.github.io/other/' },
      200,
      chooser,
    );

    expect(problems).toEqual([
      `the site is https://ada.github.io/other/, but the issue chooser's Documentation link is ${chooser}`,
    ]);
  });

  it('names a site that does not answer without signing in', () => {
    const problems = pagesProblems(site, 404, chooser);

    expect(problems).toEqual([`${chooser} answers 404 without signing in`]);
  });

  it('names a site GitHub answers without an address', () => {
    const problems = pagesProblems({ build_type: 'workflow' }, null, chooser);

    expect(problems).toEqual(['GitHub answers the site without an address']);
  });

  it('names a missing Documentation link in the issue chooser', () => {
    const problems = pagesProblems(site, 200, undefined);

    expect(problems).toEqual([
      'the issue chooser has no Documentation link: add it to .github/ISSUE_TEMPLATE/config.yml',
    ]);
  });
});

describe('chooserDocumentation', () => {
  it("reads the issue chooser's Documentation link", () => {
    const config =
      'contact_links:\n  - name: Documentation\n    url: https://ada.github.io/ripple/\n';

    const link = chooserDocumentation(config);

    expect(link).toBe('https://ada.github.io/ripple/');
  });

  it('has none when the chooser has no Documentation link', () => {
    const link = chooserDocumentation('contact_links: []\n');

    expect(link).toBeUndefined();
  });
});

describe('readmeItem', () => {
  const owner = "the visual check in GitHub's mobile app is still the owner's";

  it('passes when every image answers 200, leaving the visual check to the owner', () => {
    const item = readmeItem([['https://x.example/a.svg', 200]]);

    expect(item).toEqual({
      title: "The README's images load without signing in",
      status: 'PASS',
      details: [owner],
    });
  });

  it('names each image that answers anything else', () => {
    const item = readmeItem([['https://x.example/a.svg', 404]]);

    expect(item.details).toEqual(['https://x.example/a.svg answers 404', owner]);
  });
});

describe('rulesetItem', () => {
  it('passes when the live ruleset is the declared one', () => {
    const ruleset = {
      target: 'branch',
      enforcement: 'active',
      bypass_actors: [],
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'] } },
    };

    const item = rulesetItem(ruleset, [ruleset]);

    expect(item).toEqual({
      title: 'main is protected as .github/rulesets/main.json declares',
      status: 'PASS',
      details: [],
    });
  });
});

describe('liveRulesets', () => {
  it('skips a ruleset that answers 404, deleted between the list and its read', () => {
    const ruleset = { target: 'branch' };

    const live = liveRulesets([{ present: true, body: ruleset }, { present: false }]);

    expect(live).toStrictEqual([ruleset]);
  });
});

describe('siteAddress', () => {
  it("is the site's address when GitHub has one", () => {
    const address = siteAddress({
      present: true,
      body: { html_url: 'https://ada.github.io/ripple/' },
    });

    expect(address).toBe('https://ada.github.io/ripple/');
  });

  it('is none when GitHub has no site', () => {
    const address = siteAddress({ present: false });

    expect(address).toBeUndefined();
  });

  it('is none when GitHub answers the site without an address', () => {
    const address = siteAddress({ present: true, body: { build_type: 'workflow' } });

    expect(address).toBeUndefined();
  });
});
