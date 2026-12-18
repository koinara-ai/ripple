import { describe, expect, it } from 'bun:test';
import { actionPinProblems } from '../action-pins';

describe('actionPinProblems', () => {
  it('accepts an action pinned to a commit', () => {
    const content =
      '      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0\n';

    const problems = actionPinProblems('ci.yml', content);

    expect(problems).toEqual([]);
  });
  it('refuses an action on a moving tag, naming its line', () => {
    const content = 'steps:\n      - uses: oven-sh/setup-bun@v2\n';

    const problems = actionPinProblems('ci.yml', content);

    expect(problems).toEqual([
      'ci.yml:2: oven-sh/setup-bun@v2 is a moving ref: pin an action to a full commit SHA, with its version in a comment',
    ]);
  });
  it.each([
    ['a short SHA', 'oven-sh/setup-bun@0c5077e'],
    ['a quoted tag', '"oven-sh/setup-bun@v2"'],
    ['a reusable workflow on a branch', 'octo/ci/.github/workflows/build.yml@main'],
    ['an action named like GitHub’s', 'actions-ext/setup@v1'],
  ])('refuses %s', (_case, action) => {
    const content = `      - uses: ${action}\n`;

    const problems = actionPinProblems('ci.yml', content);

    expect(problems).toHaveLength(1);
  });
  it('refuses GitHub’s own action on a moving tag', () => {
    const content = '      - uses: actions/checkout@v7\n';

    const problems = actionPinProblems('ci.yml', content);

    expect(problems).toHaveLength(1);
  });
  it('accepts GitHub’s own action pinned to a commit, and ignores a local action', () => {
    const content = [
      '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
      '      - uses: ./.github/actions/install-gitleaks',
    ].join('\n');

    const problems = actionPinProblems('ci.yml', content);

    expect(problems).toEqual([]);
  });
});
