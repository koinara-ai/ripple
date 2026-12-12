import { describe, expect, it } from 'bun:test';
import { type Release, sinceMarkProblems } from '../since-marks';

const page = 'website/src/content/docs/reference/tools.md';

const diffAdding = (...lines: string[]): string =>
  [
    `diff --git a/${page} b/${page}`,
    `--- a/${page}`,
    `+++ b/${page}`,
    `@@ -10,0 +11,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
  ].join('\n');

const afterFixes: Release = {
  tags: ['v0.5.0', 'v0.6.0', 'v0.6.1'],
  subjects: ['fix: wake an agent for an abandoned question (#368)'],
  title: 'docs: describe the new flag',
};

describe('sinceMarkProblems', () => {
  it('finds nothing in a change that adds no mark', () => {
    expect(sinceMarkProblems(diffAdding('A plain line.'), afterFixes)).toEqual([]);
  });
  it('accepts the next patch after fixes alone', () => {
    expect(sinceMarkProblems(diffAdding('Since 0.6.2.'), afterFixes)).toEqual([]);
  });
  it('reports a mark that names an unreleased version other than the next one', () => {
    expect(sinceMarkProblems(diffAdding('Since 0.7.0.'), afterFixes)).toEqual([
      `${page}:11: "Since 0.7.0" names neither a released version nor the next one: write Since 0.6.2`,
    ]);
  });
  it('expects the next minor while a feat on main is unreleased', () => {
    const release = { ...afterFixes, subjects: ['feat(cli): add inspect (#310)', 'fix: a bug'] };

    expect(sinceMarkProblems(diffAdding('Since 0.6.2.'), release)).toEqual([
      `${page}:11: "Since 0.6.2" names neither a released version nor the next one: write Since 0.7.0`,
    ]);
  });
  it("expects the next minor for the pull request's own feat title", () => {
    const release = { ...afterFixes, title: 'feat: add a flag' };

    expect(sinceMarkProblems(diffAdding('Since 0.7.0.'), release)).toEqual([]);
  });
  it('expects the next minor for a breaking change below 1.0', () => {
    const release = { ...afterFixes, title: 'fix(cli)!: rename a flag' };

    expect(sinceMarkProblems(diffAdding('Since 0.7.0.'), release)).toEqual([]);
  });
  it('expects the next major for a breaking change from 1.0 on', () => {
    const release = { tags: ['v1.2.3'], subjects: ['feat: a'], title: 'feat!: drop a tool' };

    expect(sinceMarkProblems(diffAdding('Since 2.0.0.'), release)).toEqual([]);
  });
  it('accepts a mark of a released version', () => {
    expect(sinceMarkProblems(diffAdding('Since 0.5.0, the flag'), afterFixes)).toEqual([]);
  });
  it("expects the open release pull request's version", () => {
    const release = { ...afterFixes, openRelease: 'chore(main): release 0.8.0' };

    expect(sinceMarkProblems(diffAdding('Since 0.6.2.'), release)).toEqual([
      `${page}:11: "Since 0.6.2" names neither a released version nor the next one: write Since 0.8.0`,
    ]);
  });
  it('expects the next minor when a feat follows an open patch release', () => {
    const release = {
      ...afterFixes,
      title: 'feat: add a flag',
      openRelease: 'chore(main): release 0.6.2',
    };

    expect(sinceMarkProblems(diffAdding('Since 0.7.0.'), release)).toEqual([]);
  });
  it("expects a release pull request's own version", () => {
    const release = { ...afterFixes, title: 'chore(main): release 0.9.0' };

    expect(sinceMarkProblems(diffAdding('Since 0.9.0.'), release)).toEqual([]);
  });
  it('names the line of each mark in each file', () => {
    const diff = [
      diffAdding('Since 0.7.0.'),
      '+++ b/website/src/content/docs/guides/start.md',
      '@@ -3,2 +3,3 @@',
      ' kept',
      '-removed Since 0.7.0',
      '+Since 0.6.2. Since 0.4.4.',
    ].join('\n');

    expect(sinceMarkProblems(diff, afterFixes)).toEqual([
      `${page}:11: "Since 0.7.0" names neither a released version nor the next one: write Since 0.6.2`,
      'website/src/content/docs/guides/start.md:4: "Since 0.4.4" names neither a released version nor the next one: write Since 0.6.2',
    ]);
  });
  it('does not count an old mark that an edited line keeps', () => {
    const diff = [
      `+++ b/${page}`,
      '@@ -5 +5 @@',
      '-The `inspect` command. Since 0.3.0.',
      '+The [`inspect`](/x) command. Since 0.3.0.',
    ].join('\n');

    expect(sinceMarkProblems(diff, afterFixes)).toEqual([]);
  });
  it('counts a new mark on an edited line that keeps another', () => {
    const diff = [
      `+++ b/${page}`,
      '@@ -5 +5 @@',
      '-A flag. Since 0.3.0.',
      '+A flag. Since 0.3.0. A field. Since 0.7.0.',
    ].join('\n');

    expect(sinceMarkProblems(diff, afterFixes)).toEqual([
      `${page}:5: "Since 0.7.0" names neither a released version nor the next one: write Since 0.6.2`,
    ]);
  });
});
