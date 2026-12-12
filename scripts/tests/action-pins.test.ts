import { describe, expect, it } from 'bun:test';
import { actionPinProblems } from '../action-pins';

describe('actionPinProblems', () => {
  it('accepts a third-party action pinned to a commit', () => {
    const content =
      '      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0\n';

    const problems = actionPinProblems('ci.yml', content);

    expect(problems).toEqual([]);
  });
  it('refuses a third-party action on a moving tag, naming its line', () => {
    const content = 'steps:\n      - uses: oven-sh/setup-bun@v2\n';

    const problems = actionPinProblems('ci.yml', content);

    expect(problems).toEqual([
      'ci.yml:2: oven-sh/setup-bun@v2 is a moving ref: pin a third-party action to a full commit SHA, with its version in a comment',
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
  it("ignores GitHub's own actions and local actions", () => {
    const content = [
      '      - uses: actions/checkout@v7',
      '      - uses: ./.github/actions/install-gitleaks',
    ].join('\n');

    const problems = actionPinProblems('ci.yml', content);

    expect(problems).toEqual([]);
  });
});
