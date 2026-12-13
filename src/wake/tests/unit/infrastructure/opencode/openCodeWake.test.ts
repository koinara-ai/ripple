import { describe, expect, it } from 'bun:test';
import { harnesses } from '@/configuration/domain/value-objects/Harness';
import {
  openCodeServiceFile,
  openCodeWake,
} from '@/wake/infrastructure/adapters/opencode/openCodeWake';

describe('Waking through OpenCode', () => {
  it('adds nothing to any harness entry, since OpenCode reports the session itself', () => {
    for (const harness of harnesses) {
      expect(openCodeWake.additionsFor(harness)).toEqual({ headersFromEnvironment: {}, keys: {} });
    }
  });

  it('finds the service file under XDG_STATE_HOME when it is set', () => {
    expect(openCodeServiceFile({ XDG_STATE_HOME: '/state' }, '/home/ada')).toBe(
      '/state/opencode/service.json',
    );
  });

  it('finds the service file under the home state folder when XDG_STATE_HOME is unset', () => {
    expect(openCodeServiceFile({}, '/home/ada')).toBe(
      '/home/ada/.local/state/opencode/service.json',
    );
  });

  it('finds the service file under the home state folder when XDG_STATE_HOME is empty', () => {
    expect(openCodeServiceFile({ XDG_STATE_HOME: '' }, '/home/ada')).toBe(
      '/home/ada/.local/state/opencode/service.json',
    );
  });
});
