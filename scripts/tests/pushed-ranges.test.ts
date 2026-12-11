import { describe, expect, it } from 'bun:test';
import { pushedRanges } from '../pushed-ranges';

const local = '1111111111111111111111111111111111111111';
const remote = '2222222222222222222222222222222222222222';
const zero = '0'.repeat(40);
const everyShaKnown = (): boolean => true;

describe('The pushed ranges', () => {
  it('are none when nothing is pushed', () => {
    const ranges = pushedRanges('', 'origin', everyShaKnown);

    expect(ranges).toEqual([]);
  });

  it('span an updated branch from the commit the remote has to the one pushed', () => {
    const updates = `refs/heads/topic ${local} refs/heads/topic ${remote}\n`;

    const ranges = pushedRanges(updates, 'origin', everyShaKnown);

    expect(ranges).toEqual([`${remote}..${local}`]);
  });

  it('span a new branch over every commit the remote does not have yet', () => {
    const updates = `refs/heads/topic ${local} refs/heads/topic ${zero}\n`;

    const ranges = pushedRanges(updates, 'upstream', everyShaKnown);

    expect(ranges).toEqual([`${local} --not --remotes=upstream`]);
  });

  it('skip a deleted branch, which sends no commit', () => {
    const updates = `(delete) ${zero} refs/heads/topic ${remote}\n`;

    const ranges = pushedRanges(updates, 'origin', everyShaKnown);

    expect(ranges).toEqual([]);
  });

  it('span a branch whose remote commit was never fetched as a new branch', () => {
    const updates = `refs/heads/topic ${local} refs/heads/topic ${remote}\n`;

    const ranges = pushedRanges(updates, 'origin', (sha) => sha !== remote);

    expect(ranges).toEqual([`${local} --not --remotes=origin`]);
  });

  it('span each ref of a push that sends several', () => {
    const updates = [
      `refs/heads/topic ${local} refs/heads/topic ${remote}`,
      `refs/tags/v1 ${remote} refs/tags/v1 ${zero}`,
      '',
    ].join('\n');

    const ranges = pushedRanges(updates, 'origin', everyShaKnown);

    expect(ranges).toEqual([`${remote}..${local}`, `${remote} --not --remotes=origin`]);
  });
});
