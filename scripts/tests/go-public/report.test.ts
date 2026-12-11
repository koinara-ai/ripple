import { describe, expect, it } from 'bun:test';
import { exitCode, renderReport, type Status, unreadLists } from '../../go-public/report';

describe('exitCode', () => {
  const item = (status: Status) => ({ title: status, status, details: [] });

  it('succeeds when items pass or are pending', () => {
    const code = exitCode([item('PASS'), item('PENDING')]);

    expect(code).toBe(0);
  });

  it('fails when an item fails', () => {
    const code = exitCode([item('PASS'), item('FAIL'), item('PENDING')]);

    expect(code).toBe(1);
  });
});

describe('renderReport', () => {
  it('numbers the items of both groups, with the details under each line', () => {
    const before = [{ title: 'Discussions stay off', status: 'PASS' as const, details: [] }];
    const after = [
      { title: 'The repository is public', status: 'PENDING' as const, details: ['why'] },
    ];

    const report = renderReport(before, after);

    expect(report).toBe(
      [
        'Before the switch',
        '  1. PASS     Discussions stay off',
        'After the switch',
        '  2. PENDING  The repository is public',
        '       - why',
      ].join('\n'),
    );
  });
});

describe('unreadLists', () => {
  it('names each list GitHub has more of than the audit read', () => {
    const lists = [
      { name: 'the timeline of PR #3', hasNextPage: true },
      { name: 'the edit history of issue #4', hasNextPage: false },
    ];

    const problems = unreadLists(lists);

    expect(problems).toEqual(['the timeline of PR #3 has more entries than the audit read']);
  });
});
