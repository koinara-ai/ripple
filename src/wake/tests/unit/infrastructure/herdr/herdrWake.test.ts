import { describe, expect, it, spyOn } from 'bun:test';
import { harnesses } from '@/configuration/domain/value-objects/Harness';
import {
  debugSinkFor,
  defaultHerdrSocket,
  herdrWake,
} from '@/wake/infrastructure/adapters/herdr/herdrWake';

describe('Waking through Herdr', () => {
  it('writes debug lines to stderr only when RIPPLE_DEBUG is set and not empty', () => {
    const written = spyOn(console, 'error').mockImplementation(() => {});

    debugSinkFor({ RIPPLE_DEBUG: '1' })?.('why');
    const others = [debugSinkFor({ RIPPLE_DEBUG: '' }), debugSinkFor({})];

    expect([written.mock.calls, others]).toEqual([[['why']], [undefined, undefined]]);
    written.mockRestore();
  });
  it('adds both Herdr headers to every harness, filled from the pane environment', () => {
    for (const harness of harnesses) {
      expect(herdrWake.additionsFor(harness)).toEqual({
        headersFromEnvironment: {
          'Ripple-Herdr-Pane': 'HERDR_PANE_ID',
          'Ripple-Herdr-Socket': 'HERDR_SOCKET_PATH',
        },
        keys: {},
      });
    }
  });

  it("finds Herdr's socket in HERDR_SOCKET_PATH when it is set", () => {
    expect(defaultHerdrSocket({ HERDR_SOCKET_PATH: '/run/herdr.sock' }, '/home/ada')).toBe(
      '/run/herdr.sock',
    );
  });

  it('takes an empty HERDR_SOCKET_PATH as unset, as Herdr does', () => {
    expect(defaultHerdrSocket({ HERDR_SOCKET_PATH: '' }, '/home/ada')).toBe(
      '/home/ada/.config/herdr/herdr.sock',
    );
  });

  it('finds the Herdr socket under its config folder when HERDR_SOCKET_PATH is unset', () => {
    expect(defaultHerdrSocket({}, '/home/ada')).toBe('/home/ada/.config/herdr/herdr.sock');
  });
});
