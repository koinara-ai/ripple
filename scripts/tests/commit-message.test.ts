import { describe, expect, it } from 'bun:test';
import { commitMessageProblems } from '../commit-message';

describe('commitMessageProblems', () => {
  it('accepts a conventional header', () => {
    const message = 'feat: add registration endpoint';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([]);
  });
  it('refuses a header without a type', () => {
    const message = 'update code';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([
      'the header must read <type>(<scope>): <description>, as in "feat(cli): add inspect"',
    ]);
  });
  it('refuses a type outside the list', () => {
    const message = 'feature: add registration endpoint';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([
      '"feature" is not a type: use build, chore, ci, docs, feat, fix, perf, refactor, revert, style or test',
    ]);
  });
  it('accepts a scope and a breaking-change mark', () => {
    const message = 'feat(skill)!: rename wait argument';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([]);
  });
  it('refuses a description over 50 characters', () => {
    const message = `fix: ${'a'.repeat(51)}`;

    const problems = commitMessageProblems(message);

    expect(problems).toEqual(['the description has 51 characters: keep it to 50']);
  });
  it('refuses a description that starts with a capital letter', () => {
    const message = 'fix: Validate token expiry';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([
      'start the description in lowercase, as an imperative verb: "add", "fix", "remove"',
    ]);
  });
  it('refuses a description that ends with a period', () => {
    const message = 'fix: validate token expiry.';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual(['end the description without a period']);
  });
  it('refuses a body that does not follow a blank line', () => {
    const message = 'feat: add registration endpoint\nIt stores the agent.';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual(['leave a blank line between the header and the body']);
  });
  it('ignores the comment lines git adds to the message file', () => {
    const message =
      'feat: add registration endpoint\n# Please enter the commit message for your changes.\n';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([]);
  });
  it('lets the merge commits git writes through', () => {
    const message = 'Merge pull request #63 from owner/chore/secret-scanning';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([]);
  });
  it('lets the revert commits git writes through', () => {
    const message = 'Revert "feat(cli): add inspect"\n\nThis reverts commit 5692c3b.';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([]);
  });
  it('accepts a fixup commit while autosquash is allowed', () => {
    const message = 'fixup! feat: add registration endpoint';

    const problems = commitMessageProblems(message, { allowAutosquash: true });

    expect(problems).toEqual([]);
  });
  it('refuses a fixup commit when autosquash is not allowed', () => {
    const message = 'fixup! feat: add registration endpoint';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([
      'fold "fixup!" commits with git rebase --autosquash before the pull request',
    ]);
  });
  it('reports every problem at once, the header and the body', () => {
    const message = 'feature: add registration endpoint\nIt stores the agent.';

    const problems = commitMessageProblems(message);

    expect(problems).toHaveLength(2);
  });

  it('reports a body problem under a header without a type', () => {
    const message = 'update code\nIt stores the agent.';

    const problems = commitMessageProblems(message);

    expect(problems).toEqual([
      'the header must read <type>(<scope>): <description>, as in "feat(cli): add inspect"',
      'leave a blank line between the header and the body',
    ]);
  });
});
