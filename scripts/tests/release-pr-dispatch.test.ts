import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import ruleset from '../../.github/rulesets/main.json';
import { requiredChecks } from '../required-checks';

const workflows = '.github/workflows';
const read = (file: string): string => readFileSync(`${workflows}/${file}`, 'utf8');

// shortcut: line-based reading of the workflow YAML, enough for these files' two-space layout.
const jobIds = (text: string): string[] =>
  [...(text.split(/^jobs:\n/m)[1] ?? '').matchAll(/^ {2}([\w-]+):\s*$/gm)].map(
    (m) => m[1] as string,
  );

const jobBody = (text: string, id: string): string =>
  (text.split(new RegExp(`^ {2}${id}:\\s*$`, 'm'))[1] ?? '').split(/^ {2}[\w-]+:\s*$/m)[0] ?? '';

const dispatched = (): string[] =>
  [...jobBody(read('release.yml'), 'release-pr').matchAll(/gh workflow run (\S+\.ya?ml)/g)].map(
    (m) => m[1] as string,
  );

describe('the release PR checks', () => {
  it('dispatches the workflow of every check main requires', () => {
    const files = readdirSync(workflows).filter((file) => /\.ya?ml$/.test(file));
    const missing = requiredChecks(ruleset)
      .filter(({ context }) => {
        const owners = files.filter((file) => jobIds(read(file)).includes(context));
        return !owners.some((file) => dispatched().includes(file));
      })
      .map(({ context }) => context);
    expect(missing).toEqual([]);
  });

  it('runs the dispatching job once release-please opens the PR, in a public repository', () => {
    const job = read('release.yml').split(/^ {2}release-pr:\s*$/m)[1] ?? '';
    const condition = /^ {4}if: (.*)$/m.exec(job)?.[1] ?? '';
    expect(condition).toContain("prs_created == 'true'");
    expect(condition).toContain('!github.event.repository.private');
  });
});
