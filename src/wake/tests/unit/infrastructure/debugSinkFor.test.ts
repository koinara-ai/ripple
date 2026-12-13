import { describe, expect, it, spyOn } from 'bun:test';
import { debugSinkFor } from '@/wake/infrastructure/debugSinkFor';

describe('The debug sink of a notifier', () => {
  it.each([
    ['RIPPLE_DEBUG set', { RIPPLE_DEBUG: '1' }, [['why']]],
    ['RIPPLE_DEBUG empty', { RIPPLE_DEBUG: '' }, []],
    ['RIPPLE_DEBUG unset', {}, []],
  ])('writes to stderr only with %s', (_case, environment, written) => {
    const stderr = spyOn(console, 'error').mockImplementation(() => {});

    debugSinkFor(environment)('why');
    const calls = [...stderr.mock.calls];
    stderr.mockRestore();

    expect(calls).toEqual(written);
  });
});
