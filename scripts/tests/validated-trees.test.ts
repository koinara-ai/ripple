import { describe, expect, it } from 'bun:test';
import {
  failingTests,
  isValidated,
  passCounts,
  pushedCommits,
  stampWith,
} from '../validated-trees';

const local = '1111111111111111111111111111111111111111';
const other = '3333333333333333333333333333333333333333';
const zero = '0'.repeat(40);

describe('The commits a push sends', () => {
  it('are the local commit of every ref that is not a deletion', () => {
    const updates = [
      `refs/heads/topic ${local} refs/heads/topic ${other}`,
      `(delete) ${zero} refs/heads/old ${other}`,
      `refs/heads/new ${other} refs/heads/new ${zero}`,
      '',
    ].join('\n');

    expect(pushedCommits(updates)).toEqual([local, other]);
  });
});

describe('A push', () => {
  it('is validated when the stamp holds the tree of every commit it sends', () => {
    expect(isValidated('aaa\nbbb\n', ['bbb', 'aaa'])).toBe(true);
  });

  it('is not validated when one tree is missing from the stamp', () => {
    expect(isValidated('aaa\n', ['aaa', 'bbb'])).toBe(false);
  });

  it('is not validated by an empty stamp', () => {
    expect(isValidated('', ['aaa'])).toBe(false);
  });

  it('that sends no commit has nothing to validate', () => {
    expect(isValidated('', [])).toBe(true);
  });
});

describe('The stamp', () => {
  it('gains the tree that passed, once', () => {
    expect(stampWith(stampWith('', 'aaa', 3), 'aaa', 3)).toBe('aaa\n');
  });

  it('forgets its oldest trees past the limit', () => {
    expect(stampWith('aaa\nbbb\nccc\n', 'ddd', 3)).toBe('bbb\nccc\nddd\n');
  });
});

describe('The validate log', () => {
  const log = [
    '(pass) a > fine [1.00ms]',
    '(fail) The hook > skips a tree [3.00ms]',
    '(fail) The hook > skips a tree [3.00ms]',
    '(fail) The stamp > forgets [1.00ms]',
    ' 40 pass',
    ' 2 fail',
    'Ran 42 tests across 3 files. [1.00s]',
    ' 7 pass',
    ' 0 fail',
  ].join('\n');

  it('names each failing test once, without its timing', () => {
    expect(failingTests(log)).toEqual(['The hook > skips a tree', 'The stamp > forgets']);
  });

  it('gives every count line', () => {
    expect(passCounts(log)).toEqual([' 40 pass', ' 2 fail', ' 7 pass', ' 0 fail']);
  });
});
