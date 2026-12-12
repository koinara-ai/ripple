import { describe, expect, it } from 'bun:test';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { stopForWriteError } from '@/shared/infrastructure/cli/stopForWriteError';

const writeError = (code: string, message: string) => Object.assign(new Error(message), { code });

describe('Stopping on a write error', () => {
  it('stops without a failure when the reader closed its end', () => {
    const stop = new AbortController();

    stopForWriteError(stop, writeError('EPIPE', 'broken pipe'));

    expect(stop.signal.aborted).toBe(true);
    expect(stop.signal.reason).not.toBeInstanceOf(CommandFailure);
  });

  it('stops with a failure of exit 1 naming the error for any other write error', () => {
    const stop = new AbortController();

    stopForWriteError(stop, writeError('EIO', 'input/output error'));

    expect(stop.signal.reason).toBeInstanceOf(CommandFailure);
    expect(stop.signal.reason).toMatchObject({
      exitCode: 1,
      message: 'Cannot write the output: input/output error.',
    });
  });
});
