import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { runCli } from '@/shared/infrastructure/cli/runCli';
import { Factory } from '@/shared/infrastructure/factory';

describe('runCli', () => {
  afterEach(() => {
    process.exitCode = 0;
  });

  it.each([
    [new TypeError('boom'), 'ripple: boom\n'],
    ['a plain string', 'ripple: a plain string\n'],
  ])('prints one plain line and exits 1 for an unexpected error %p', async (thrown, line) => {
    spyOn(Factory, 'createAgentCommandHandler').mockImplementation(() => {
      throw thrown;
    });
    const written: string[] = [];
    spyOn(process.stderr, 'write').mockImplementation((text) => {
      written.push(String(text));
      return true;
    });

    const exitCode = await runCli(['agent', 'list']);

    expect({ exitCode, written }).toEqual({ exitCode: 1, written: [line] });
  });
});
