import { describe, expect, it } from 'bun:test';
import { commitMessageProblems } from '../commit-message';

const productHint =
  'feat, fix, perf and breaking changes must change the product (src/ outside tests, skills/, package.json, bun.lock, .bun-version, tsconfig.json or scripts/build-release.ts): use refactor, test, docs, chore, build or ci, without a breaking mark';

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
  it('refuses a pull request title in the merge header git writes', () => {
    const title = 'Merge whatever I want, Capitalised.';

    const problems = commitMessageProblems(title, { title: true });

    expect(problems).toEqual([
      'the header must read <type>(<scope>): <description>, as in "feat(cli): add inspect"',
    ]);
  });
  it('refuses a pull request title in the revert header git writes', () => {
    const title = 'Revert "feat: add search"';

    const problems = commitMessageProblems(title, { title: true });

    expect(problems).toEqual([
      'the header must read <type>(<scope>): <description>, as in "feat(cli): add inspect"',
    ]);
  });
  it('lets Dependabot write its own description, with the type still checked', () => {
    const title =
      'ci: Bump googleapis/release-please-action from 5.0.2 to 5.0.3 in the actions group across 1 directory';

    expect(commitMessageProblems(title, { dependabot: true, title: true })).toEqual([]);
    expect(commitMessageProblems(title, { title: true })).not.toEqual([]);
    expect(commitMessageProblems('Bump x from 1 to 2', { dependabot: true, title: true })).toEqual([
      'the header must read <type>(<scope>): <description>, as in "feat(cli): add inspect"',
    ]);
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

  describe('with the files the change touches', () => {
    it('refuses a feat that changes only scripts, with a hint to retype it', () => {
      const message = 'feat: add label script';

      const problems = commitMessageProblems(message, { files: ['scripts/labels.ts'] });

      expect(problems).toEqual([productHint]);
    });
    it('accepts a feat that changes a file under src/', () => {
      const message = 'feat(messaging): add a reply';

      const problems = commitMessageProblems(message, {
        files: ['scripts/labels.ts', 'src/messaging/domain/entities/Message.ts'],
      });

      expect(problems).toEqual([]);
    });
    it('lets a chore through whatever it changes', () => {
      const message = 'chore: add label script';

      const problems = commitMessageProblems(message, { files: ['scripts/labels.ts'] });

      expect(problems).toEqual([]);
    });
    it('refuses a fix that changes only scripts', () => {
      const message = 'fix: keep the label script offline';

      const problems = commitMessageProblems(message, { files: ['scripts/labels.ts'] });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a perf that changes only scripts', () => {
      const message = 'perf: cache the label script build';

      const problems = commitMessageProblems(message, { files: ['scripts/labels.ts'] });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a fix that changes only the tests under src/', () => {
      const message = 'fix(messaging): cover a late reply';

      const problems = commitMessageProblems(message, {
        files: ['src/messaging/tests/unit/domain/Message.test.ts'],
      });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a fix that changes only a test file beside the code', () => {
      const message = 'fix(cli): cover the inspect output';

      const problems = commitMessageProblems(message, { files: ['src/cli/inspect.test.ts'] });

      expect(problems).toEqual([productHint]);
    });
    it('accepts a feat that changes the agent skill', () => {
      const message = 'feat(skill): treat a pointer as a call to wait';

      const problems = commitMessageProblems(message, { files: ['skills/ripple/SKILL.md'] });

      expect(problems).toEqual([]);
    });
    it('accepts a feat that changes package.json', () => {
      const message = 'feat: ship the mcp server package';

      const problems = commitMessageProblems(message, { files: ['package.json'] });

      expect(problems).toEqual([]);
    });
    it('accepts a fix that changes bun.lock', () => {
      const message = 'fix: pin the patched mcp server';

      const problems = commitMessageProblems(message, { files: ['bun.lock'] });

      expect(problems).toEqual([]);
    });
    it('refuses a breaking feat that changes only scripts', () => {
      const message = 'feat(cli)!: rename the label script';

      const problems = commitMessageProblems(message, { files: ['scripts/labels.ts'] });

      expect(problems).toEqual([productHint]);
    });
    it('checks nothing about the files when none are given', () => {
      const message = 'feat: add label script';

      const problems = commitMessageProblems(message, {});

      expect(problems).toEqual([]);
    });
    it('accepts a fix that changes only the docs site', () => {
      const message = 'fix(site): full-size monograms';

      const problems = commitMessageProblems(message, {
        files: ['website/src/components/Monogram.astro', 'website/package.json'],
      });

      expect(problems).toEqual([]);
    });
    it('does not count a src folder outside the root as the product', () => {
      const message = 'feat: sync the skill into the site';

      const problems = commitMessageProblems(message, {
        files: [
          'website/src/content/docs/skill.md',
          'website/scripts/sync-content.ts',
          'README.md',
        ],
      });

      expect(problems).toEqual([productHint]);
    });
    it('leaves the files of a fixup commit to the commit it folds into', () => {
      const message = 'fixup! feat(messaging): add a reply';

      const problems = commitMessageProblems(message, {
        allowAutosquash: true,
        files: ['src/messaging/tests/unit/domain/Message.test.ts'],
      });

      expect(problems).toEqual([]);
    });
    it('accepts a fix that bumps the bun runtime', () => {
      const message = 'fix: take the bun runtime with the socket fix';

      const problems = commitMessageProblems(message, { files: ['.bun-version'] });

      expect(problems).toEqual([]);
    });
    it('accepts a fix to the release build', () => {
      const message = 'fix: keep the sourcemap out of the release build';

      const problems = commitMessageProblems(message, { files: ['scripts/build-release.ts'] });

      expect(problems).toEqual([]);
    });
    it('accepts a fix to how imports resolve', () => {
      const message = 'fix: resolve the src alias in the binary';

      const problems = commitMessageProblems(message, { files: ['tsconfig.json'] });

      expect(problems).toEqual([]);
    });
    it('refuses a fix that changes only a fake under src tests', () => {
      const message = 'fix(messaging): let the fake clock jump';

      const problems = commitMessageProblems(message, {
        files: ['src/messaging/tests/fakes/FakeClock.ts'],
      });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a feat that changes only a nested skills folder', () => {
      const message = 'feat: describe the agent skill';

      const problems = commitMessageProblems(message, { files: ['docs/skills/ripple.md'] });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a feat that changes only the site package.json and a script', () => {
      const message = 'feat: build the site with astro 6';

      const problems = commitMessageProblems(message, {
        files: ['website/package.json', 'scripts/labels.ts'],
      });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a breaking chore that changes only scripts', () => {
      const message = 'chore(cli)!: drop the label script';

      const problems = commitMessageProblems(message, { files: ['scripts/labels.ts'] });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a chore with a breaking change footer that changes only scripts', () => {
      const message = 'chore: drop the label script\n\nBREAKING CHANGE: the script is gone.';

      const problems = commitMessageProblems(message, { files: ['scripts/labels.ts'] });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a chore with a hyphenated breaking change footer', () => {
      const message = 'chore: drop the label script\n\nBREAKING-CHANGE: the script is gone.';

      const problems = commitMessageProblems(message, { files: ['scripts/labels.ts'] });

      expect(problems).toEqual([productHint]);
    });
    it('refuses a feat that changes no file', () => {
      const message = 'feat: add label script';

      const problems = commitMessageProblems(message, { files: [] });

      expect(problems).toEqual([productHint]);
    });
  });
});
