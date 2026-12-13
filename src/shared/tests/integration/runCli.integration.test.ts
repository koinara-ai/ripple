import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '@/shared/infrastructure/cli/runCli';
import { Factory } from '@/shared/infrastructure/factory';

// The body files of ripple call are real files: what runCli hands the handler, or refuses.
describe('runCli reading the body file of ripple call', () => {
  let calls: unknown[][];
  let stderr: string[];
  let directory: string;

  const run = async (args: string[]) => {
    calls = [];
    stderr = [];
    spyOn(Factory, 'createCallCommandHandler').mockImplementation(
      () =>
        ({
          call: async (...callArgs: unknown[]) => {
            calls.push(callArgs);
            return { stdout: '', stderr: '' };
          },
        }) as unknown as ReturnType<typeof Factory.createCallCommandHandler>,
    );
    spyOn(process.stderr, 'write').mockImplementation((text) => {
      stderr.push(String(text));
      return true;
    });
    return runCli(['call', ...args]);
  };

  afterEach(async () => {
    process.exitCode = 0;
    mock.restore();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  const bodyFile = async (text: string) => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-body-'));
    const path = join(directory, 'body.txt');
    await writeFile(path, text);
    return path;
  };

  it('sets the body to the text of --body-file, verbatim', async () => {
    const path = await bodyFile('héllo\n');

    const exitCode = await run(['send', '{"to":["ada"]}', '--body-file', path]);

    expect({ exitCode, calls: JSON.stringify(calls) }).toEqual({
      exitCode: 0,
      calls: JSON.stringify([['send', { to: ['ada'], body: 'héllo\n' }, {}]]),
    });
  });

  it('names a --body-file it cannot read', async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-body-'));
    const path = join(directory, 'missing.txt');

    const exitCode = await run(['send', '--body-file', path]);

    expect({ exitCode, calls }).toEqual({ exitCode: 2, calls: [] });
    expect(stderr.join('')).toMatch(new RegExp(`^Cannot read ${path}: .*ENOENT`));
  });

  it('refuses a body file that holds a token, as when the two path flags are swapped', async () => {
    const token = `rpl_${'B'.repeat(43)}`;
    const path = await bodyFile(`${token}\n`);

    const exitCode = await run(['send', '{"to":["ada"],"kind":"note"}', '--body-file', path]);

    expect({ exitCode, calls }).toEqual({ exitCode: 2, calls: [] });
    expect(stderr.join('')).toStartWith('ripple call takes no token as an argument');
    expect(stderr.join('').includes(token)).toBe(false);
  });
});
