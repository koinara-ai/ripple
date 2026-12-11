import { describe, expect, it } from 'bun:test';
import { harnessEnvironment } from '../harness-environment';

describe('harnessEnvironment', () => {
  it('keeps the path and the home of the parent', () => {
    const parent = { PATH: '/usr/bin', HOME: '/home/ada' };

    const environment = harnessEnvironment(parent);

    expect(environment).toEqual({ PATH: '/usr/bin', HOME: '/home/ada' });
  });
  it('drops everything else, such as a session token', () => {
    const parent = { PATH: '/usr/bin', HOME: '/home/ada', HOST_SESSION_TOKEN: 'secret' };

    const environment = harnessEnvironment(parent);

    expect(environment).toEqual({ PATH: '/usr/bin', HOME: '/home/ada' });
  });
  it('leaves out the variables the parent does not set', () => {
    const parent = { PATH: '/usr/bin' };

    const environment = harnessEnvironment(parent);

    expect(Object.keys(environment)).toEqual(['PATH']);
  });
  it('keeps the locale', () => {
    const parent = { PATH: '/usr/bin', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' };

    const environment = harnessEnvironment(parent);

    expect(environment).toEqual({ PATH: '/usr/bin', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' });
  });
  it('keeps the user, the shell, the terminal, the temporary folder and the time zone', () => {
    const parent = {
      USER: 'ada',
      LOGNAME: 'ada',
      SHELL: '/bin/zsh',
      TERM: 'xterm-256color',
      TMPDIR: '/tmp/ada',
      TZ: 'Europe/Madrid',
    };

    const environment = harnessEnvironment(parent);

    expect(environment).toEqual(parent);
  });
  it('adds or replaces what the run sets itself', () => {
    const parent = { PATH: '/usr/bin', HOME: '/home/ada', PWD: '/home/ada' };

    const environment = harnessEnvironment(parent, {
      PWD: '/run/workspace',
      XDG_CONFIG_HOME: '/run/config',
    });

    expect(environment).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/ada',
      PWD: '/run/workspace',
      XDG_CONFIG_HOME: '/run/config',
    });
  });
});
