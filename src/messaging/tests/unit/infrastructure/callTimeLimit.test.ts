import { describe, expect, it } from 'bun:test';
import { callTimeLimitSeconds } from '@/messaging/infrastructure/cli/CallCommandHandler';

describe('The time limit of ripple call', () => {
  it('holds news with no limit, until news', () => {
    const limit = callTimeLimitSeconds('news', {});

    expect(limit.isNone()).toBe(true);
  });

  it.each([
    [{ timeout_seconds: 0 }, 10],
    [{ timeout_seconds: 12 }, 22],
    [{ timeout_seconds: 600 }, 610],
    [{}, 60],
    [{ timeout_seconds: 601 }, 60],
    [{ timeout_seconds: -1 }, 60],
    [{ timeout_seconds: 1.5 }, 60],
    [{ timeout_seconds: '12' }, 60],
  ])('gives wait %j a limit of %d s, ten past its own', (args, seconds) => {
    const limit = callTimeLimitSeconds('wait', args);

    expect(limit.getOrThrow()).toBe(seconds);
  });

  it.each(['agents', 'send', 'inbox', 'nope'])(
    'gives %s the 10 s of an operator request',
    (tool) => {
      const limit = callTimeLimitSeconds(tool, { timeout_seconds: 30 });

      expect(limit.getOrThrow()).toBe(10);
    },
  );
});
