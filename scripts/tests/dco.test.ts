import { describe, expect, it } from 'bun:test';
import { type DcoCommit, dcoProblems } from '../dco';

const commit = (message: string, overrides: Partial<DcoCommit> = {}): DcoCommit => ({
  sha: 'abc1234',
  authorName: 'Ada Lovelace',
  authorEmail: 'ada@example.com',
  message,
  ...overrides,
});

describe('dcoProblems', () => {
  it('accepts a commit signed off by its author', () => {
    const signed = commit('fix: a\n\nSigned-off-by: Ada Lovelace <ada@example.com>');
    expect(dcoProblems([signed])).toEqual([]);
  });

  it('refuses an unsigned commit, naming the line to add', () => {
    expect(dcoProblems([commit('fix: a')])).toEqual([
      'abc1234: no "Signed-off-by: Ada Lovelace <ada@example.com>" line: sign with `git commit -s`',
    ]);
  });

  it('refuses a sign-off by someone other than the author', () => {
    const other = commit('fix: a\n\nSigned-off-by: Bob <bob@example.com>');
    expect(dcoProblems([other])).toHaveLength(1);
  });

  it('matches the email without regard to case, and any trailer among others', () => {
    const signed = commit(
      'fix: a\n\nSigned-off-by: Ada Lovelace <ADA@Example.com>\nCo-Authored-By: B <b@x.y>',
    );
    expect(dcoProblems([signed])).toEqual([]);
  });

  it('reports every unsigned commit and none that is signed', () => {
    const signed = commit('a\n\nSigned-off-by: Ada Lovelace <ada@example.com>');
    expect(
      dcoProblems([commit('b', { sha: 'one' }), signed, commit('c', { sha: 'two' })]),
    ).toHaveLength(2);
  });
});
