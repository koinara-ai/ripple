import { describe, expect, it } from 'bun:test';
import { harnessEnvironment } from '../harness-environment';

describe('harnessEnvironment', () => {
  it('keeps the path and the home of the parent', () => {
    const parent = { PATH: '/usr/bin', HOME: '/home/ada' };

    const environment = harnessEnvironment(parent);

    expect(environment).toEqual({ PATH: '/usr/bin', HOME: '/home/ada' });
  });
});
