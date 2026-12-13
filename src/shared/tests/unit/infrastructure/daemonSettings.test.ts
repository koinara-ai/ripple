import { describe, expect, it } from 'bun:test';
import { Maybe } from '@/shared/domain/Maybe';
import {
  parseWakes,
  resolveDataDirectory,
  resolvePort,
} from '@/shared/infrastructure/daemon/daemonSettings';

const unix = { platform: 'linux' as const, homeDirectory: '/home/ada' };

describe('Resolving the data directory', () => {
  it('takes the --data-dir option first', () => {
    const directory = resolveDataDirectory({
      ...unix,
      option: Maybe.some('/srv/ripple'),
      configured: Maybe.none(),
      environment: { RIPPLE_DATA_DIR: '/env/ripple' },
    });

    expect(directory).toBe('/srv/ripple');
  });

  it('takes RIPPLE_DATA_DIR when no option is given', () => {
    const directory = resolveDataDirectory({
      ...unix,
      option: Maybe.none(),
      configured: Maybe.none(),
      environment: { RIPPLE_DATA_DIR: '/env/ripple', XDG_DATA_HOME: '/xdg' },
    });

    expect(directory).toBe('/env/ripple');
  });

  it("takes the configuration file's data directory after RIPPLE_DATA_DIR", () => {
    const configured = Maybe.some('/work/team/data');

    const directories = [
      resolveDataDirectory({
        ...unix,
        option: Maybe.none(),
        configured,
        environment: { RIPPLE_DATA_DIR: '/env/ripple' },
      }),
      resolveDataDirectory({ ...unix, option: Maybe.none(), configured, environment: {} }),
    ];

    expect(directories).toEqual(['/env/ripple', '/work/team/data']);
  });

  it('takes the --data-dir option over RIPPLE_DATA_DIR and the configuration file', () => {
    const directory = resolveDataDirectory({
      ...unix,
      option: Maybe.some('/srv/ripple'),
      configured: Maybe.some('/work/team/data'),
      environment: { RIPPLE_DATA_DIR: '/env/ripple' },
    });

    expect(directory).toBe('/srv/ripple');
  });

  it('uses XDG_DATA_HOME, or ~/.local/share, on Linux and macOS', () => {
    const withXdg = resolveDataDirectory({
      ...unix,
      option: Maybe.none(),
      configured: Maybe.none(),
      environment: { XDG_DATA_HOME: '/xdg' },
    });
    const withoutXdg = resolveDataDirectory({
      platform: 'darwin',
      homeDirectory: '/Users/ada',
      option: Maybe.none(),
      configured: Maybe.none(),
      environment: {},
    });

    expect([withXdg, withoutXdg]).toEqual(['/xdg/ripple', '/Users/ada/.local/share/ripple']);
  });

  it('uses %LOCALAPPDATA% on Windows', () => {
    const directory = resolveDataDirectory({
      platform: 'win32',
      homeDirectory: 'C:\\Users\\ada',
      option: Maybe.none(),
      configured: Maybe.none(),
      environment: { LOCALAPPDATA: 'C:\\Users\\ada\\AppData\\Local' },
    });

    expect(directory).toBe('C:\\Users\\ada\\AppData\\Local\\ripple');
  });
});

describe('Resolving the port', () => {
  it('takes the --port option, then RIPPLE_PORT, then 7475', () => {
    const ports = [
      resolvePort({
        option: Maybe.some('9000'),
        configured: Maybe.none(),
        environment: { RIPPLE_PORT: '8000' },
      }),
      resolvePort({
        option: Maybe.none(),
        configured: Maybe.none(),
        environment: { RIPPLE_PORT: '8000' },
      }),
      resolvePort({ option: Maybe.none(), configured: Maybe.none(), environment: {} }),
    ];

    expect(ports).toEqual([9000, 8000, 7475]);
  });

  it("takes the configuration file's port after RIPPLE_PORT", () => {
    const configured = Maybe.some(7480);

    const ports = [
      resolvePort({ option: Maybe.none(), configured, environment: { RIPPLE_PORT: '8000' } }),
      resolvePort({ option: Maybe.none(), configured, environment: {} }),
    ];

    expect(ports).toEqual([8000, 7480]);
  });

  it('takes the --port option over RIPPLE_PORT and the configuration file', () => {
    const port = resolvePort({
      option: Maybe.some('9000'),
      configured: Maybe.some(7480),
      environment: { RIPPLE_PORT: '8000' },
    });

    expect(port).toBe(9000);
  });

  it('accepts the highest port, 65535, and the lowest for RIPPLE_PORT, 1', () => {
    const ports = ['65535', '1'].map((value) =>
      resolvePort({
        option: Maybe.none(),
        configured: Maybe.none(),
        environment: { RIPPLE_PORT: value },
      }),
    );

    expect(ports).toEqual([65535, 1]);
  });

  it('accepts port 0, which asks the system for a free port', () => {
    const port = resolvePort({
      option: Maybe.some('0'),
      configured: Maybe.none(),
      environment: {},
    });

    expect(port).toBe(0);
  });

  it('refuses RIPPLE_PORT=0, which no client can reach', () => {
    const refusal = () =>
      resolvePort({
        option: Maybe.none(),
        configured: Maybe.none(),
        environment: { RIPPLE_PORT: '0' },
      });

    expect(refusal).toThrow('"0" is not a port: use a number from 1 to 65535');
  });

  it('refuses a port that is not a number from 0 to 65535', () => {
    const invalid = ['http', '-1', '65536', '80.5'];

    const refusals = invalid.map(
      (value) => () =>
        resolvePort({ option: Maybe.some(value), configured: Maybe.none(), environment: {} }),
    );

    for (const refusal of refusals) {
      expect(refusal).toThrow('is not a port');
    }
  });
});

describe('Reading the --wake flags', () => {
  it.each<[string[], string[]]>([
    [[], []],
    [['herdr'], ['herdr']],
    [
      ['herdr', 'claude-code'],
      ['herdr', 'claude-code'],
    ],
    [
      ['claude-code', 'herdr'],
      ['claude-code', 'herdr'],
    ],
    [['opencode'], ['opencode']],
    [['in-session'], ['in-session']],
    [
      ['opencode', 'herdr', 'claude-code'],
      ['opencode', 'herdr', 'claude-code'],
    ],
    [
      ['claude-code', 'opencode', 'herdr'],
      ['claude-code', 'opencode', 'herdr'],
    ],
  ])('reads --wake %p as the paths in that order', (options, wakes) => {
    expect<readonly string[]>(parseWakes(options)).toEqual(wakes);
  });

  it.each([
    [['tmux'], '--wake must be "herdr", "claude-code", "opencode" or "in-session".'],
    [['herdr-x'], '--wake must be "herdr", "claude-code", "opencode" or "in-session".'],
    [['Herdr'], '--wake must be "herdr", "claude-code", "opencode" or "in-session".'],
    [[''], '--wake must be "herdr", "claude-code", "opencode" or "in-session".'],
    [['herdr', 'claude-code', 'herdr'], '--wake must not repeat "herdr".'],
    [['opencode', 'opencode'], '--wake must not repeat "opencode".'],
  ])('refuses --wake %p', (options, message) => {
    const reading = () => parseWakes(options);

    expect(reading).toThrow(message);
  });
});
