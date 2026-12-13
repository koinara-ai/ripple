import { describe, expect, it } from 'bun:test';
import {
  cannotReach,
  daemonUrl,
  didNotAnswer,
  notRippleBody,
} from '@/shared/infrastructure/cli/daemonMessages';

describe('The failures of a client of the daemon', () => {
  const url = daemonUrl(7475);

  it.each([
    [
      cannotReach(url),
      3,
      'Cannot reach the Ripple daemon at http://127.0.0.1:7475. Start it with ripple serve.',
    ],
    [
      didNotAnswer(url, 60),
      3,
      'The Ripple daemon at http://127.0.0.1:7475 did not answer within 60 s. Restart ripple serve.',
    ],
    [
      notRippleBody(url, 502),
      1,
      'The Ripple daemon at http://127.0.0.1:7475 answered HTTP 502 without a Ripple body.',
    ],
  ] as const)('words %p with its exit code', (failure, exitCode, message) => {
    expect({ exitCode: failure.exitCode, message: failure.message }).toEqual({ exitCode, message });
  });
});
