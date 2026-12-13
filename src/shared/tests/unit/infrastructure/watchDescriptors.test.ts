import { describe, expect, it } from 'bun:test';
import {
  checkDescriptors,
  openCount,
  parseLimit,
  softLimit,
  watchDescriptors,
} from '@/shared/infrastructure/daemon/watchDescriptors';

const run = (open: number, limit: number, lastLoggedAt: number | undefined, now: number) => {
  const lines: string[] = [];
  const loggedAt = checkDescriptors({ open, limit, now, lastLoggedAt, log: (l) => lines.push(l) });
  return { lines, loggedAt };
};

describe('Watching the descriptors', () => {
  it('stays quiet while the daemon is well below its limit', () => {
    expect(run(100, 256, undefined, 0)).toEqual({ lines: [], loggedAt: undefined });
  });

  it('logs one line with the count and the limit when 90% are open', () => {
    const { lines, loggedAt } = run(231, 256, undefined, 1000);
    expect(lines).toEqual([
      'ripple: 231 of 256 file descriptors are open; at the limit every new connection is refused. Raise the open-file limit of the daemon (ulimit -n, LimitNOFILE).',
    ]);
    expect(loggedAt).toBe(1000);
  });

  it('stays quiet for a minute after a line, then logs again', () => {
    expect(run(250, 256, 1000, 60_999).lines).toEqual([]);
    expect(run(250, 256, 1000, 61_000).lines).toHaveLength(1);
  });

  it('keeps the last time it logged when it stays quiet', () => {
    expect(run(250, 256, 1000, 2000).loggedAt).toBe(1000);
  });

  it('logs at exactly 90% and not a descriptor below', () => {
    expect(run(90, 100, undefined, 0).lines).toHaveLength(1);
    expect(run(89, 100, undefined, 0).lines).toHaveLength(0);
  });

  it('reads a limit only when it is a positive integer', () => {
    expect([parseLimit('256\n'), parseLimit('unlimited'), parseLimit(''), parseLimit('0')]).toEqual(
      [256, undefined, undefined, undefined],
    );
    expect(parseLimit('-5')).toBeUndefined();
    expect(parseLimit('1.5')).toBeUndefined();
  });

  it('reads the limit of the shell it starts', () => {
    const expected = Bun.spawnSync(['sh', '-c', 'ulimit -n']).stdout.toString().trim();
    expect(String(softLimit())).toBe(expected === 'unlimited' ? 'undefined' : expected);
  });

  it('has no limit, and does not throw, where there is no sh', () => {
    expect(softLimit('no-such-shell-209')).toBeUndefined();
  });

  it('counts the descriptors listed, takes EMFILE for a full table and anything else for none', () => {
    const fail = (code: string) => () => {
      throw Object.assign(new Error('x'), { code });
    };
    expect(openCount(50, () => ['0', '1', '2'])).toBe(3);
    expect(openCount(1e6)).toBeGreaterThan(2);
    expect(openCount(50, fail('EMFILE'))).toBe(50);
    expect(openCount(50, fail('ENOENT'))).toBe(0);
  });

  it('checks on its interval, logs, and stops when told', async () => {
    const lines: string[] = [];
    let calls = 0;
    const stop = watchDescriptors(10, {
      count: () => ++calls * 0 + 10,
      log: (l) => lines.push(l),
      everyMs: 5,
    });
    await Bun.sleep(40);
    stop();
    expect(lines).toHaveLength(1);
    const before = calls;
    await Bun.sleep(30);
    expect(calls).toBe(before);
    expect(lines[0]).toContain('10 of 10');
  });

  it('does not watch without a limit', async () => {
    const lines: string[] = [];
    watchDescriptors(undefined, { count: () => 10, log: (l) => lines.push(l), everyMs: 5 });
    await Bun.sleep(30);
    expect(lines).toEqual([]);
  });
});
