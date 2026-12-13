import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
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

describe('runCli printing a failure', () => {
  afterEach(() => {
    process.exitCode = 0;
    mock.restore();
  });

  it('prints the JSON of a refusal on stdout and its line on stderr', async () => {
    spyOn(Factory, 'createAgentCommandHandler').mockImplementation(() => {
      throw new CommandFailure('Ripple refused read: invalid_argument: no.', 1, '{"error":{}}\n');
    });
    const written: [string, string][] = [];
    spyOn(process.stdout, 'write').mockImplementation((text) => {
      written.push(['stdout', String(text)]);
      return true;
    });
    spyOn(process.stderr, 'write').mockImplementation((text) => {
      written.push(['stderr', String(text)]);
      return true;
    });

    const exitCode = await runCli(['agent', 'list']);

    expect({ exitCode, written }).toEqual({
      exitCode: 1,
      written: [
        ['stdout', '{"error":{}}\n'],
        ['stderr', 'Ripple refused read: invalid_argument: no.\n'],
      ],
    });
  });
});

describe('runCli reading the arguments of ripple call', () => {
  const usageLine =
    "usage: ripple call <tool> ['<json arguments>'] [--body-file <path> | --body-stdin] [--token-file <path>]";
  let calls: unknown[][];
  let stderr: string[];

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

  afterEach(() => {
    process.exitCode = 0;
    mock.restore();
  });

  it('passes the tool, its JSON object and the token file, wherever the option stands', async () => {
    const exitCode = await run(['--token-file', '/t', 'wait', '{"timeout_seconds":0}']);

    expect({ exitCode, calls: JSON.stringify(calls) }).toEqual({
      exitCode: 0,
      calls: JSON.stringify([['wait', { timeout_seconds: 0 }, { value: '/t' }]]),
    });
  });

  it('passes no arguments as an empty object and no token file', async () => {
    const exitCode = await run(['agents']);

    expect({ exitCode, calls: JSON.stringify(calls) }).toEqual({
      exitCode: 0,
      calls: JSON.stringify([['agents', {}, {}]]),
    });
  });

  it.each([
    ['no tool', []],
    ['an empty tool', ['']],
    ['a third positional', ['send', '{}', 'more']],
  ])('refuses %s with the usage', async (_case, args) => {
    const exitCode = await run(args);

    expect({ exitCode, calls, stderr }).toEqual({
      exitCode: 2,
      calls: [],
      stderr: [`${usageLine}\n`],
    });
  });

  it.each([
    ['an array', '[]'],
    ['a number', '1'],
    ['a string', '"x"'],
    ['null', 'null'],
  ])('refuses %s as the arguments, with the reason and the usage', async (_case, json) => {
    const exitCode = await run(['send', json]);

    expect({ exitCode, calls, stderr }).toEqual({
      exitCode: 2,
      calls: [],
      stderr: [`The arguments of ripple call must be a JSON object.\n${usageLine}\n`],
    });
  });

  it.each([
    ['a broken object', '{to:'],
    ['a bare word, which the parser would quote', 'hunter2'],
  ])('refuses %s as not JSON, quoting nothing of it', async (_case, json) => {
    const exitCode = await run(['send', json]);

    expect({ exitCode, calls, stderr }).toEqual({
      exitCode: 2,
      calls: [],
      stderr: [`The arguments of ripple call are not JSON.\n${usageLine}\n`],
    });
  });

  it.each([
    ['an agent token as the tool', (token: string) => [token]],
    ['an agent token as the arguments', (token: string) => ['agents', token]],
    ['the operator token as the tool', (token: string) => [token.replace('rpl_', 'rpo_')]],
    ['a token inside the tool', (token: string) => [`agents${token}`]],
    ['a token as a JSON value', (token: string) => ['send', `{"to":"${token}"}`]],
    ['a token as the value of --token-file', (token: string) => ['agents', '--token-file', token]],
    ['a token in --token-file=', (token: string) => ['agents', `--token-file=${token}`]],
    ['a token as the value of --body-file', (token: string) => ['send', '--body-file', token]],
    ['a token in --body-file=', (token: string) => ['send', `--body-file=${token}`]],
    ['a token as an option', (token: string) => ['agents', `--${token}`]],
    ['a token in --token=', (token: string) => ['agents', `--token=${token}`]],
    ['a token and a space', (token: string) => [`${token} `]],
    [
      'a token escaped in the JSON',
      (token: string) => ['send', `{"to":"${token.replace('_', '\\u005f')}"}`],
    ],
    ['a token and a newline', (token: string) => ['agents', `${token}\n`]],
  ])('refuses %s without repeating it or sending anything', async (_case, place) => {
    const token = `rpl_${'S'.repeat(43)}`;

    const exitCode = await run(place(token));

    expect({ exitCode, calls, stderr }).toEqual({
      exitCode: 2,
      calls: [],
      stderr: [
        `ripple call takes no token as an argument: set RIPPLE_TOKEN or pass --token-file <path>. Nothing was sent.\n${usageLine}\n`,
      ],
    });
  });

  it('refuses an empty --token-file with the usage', async () => {
    const exitCode = await run(['agents', '--token-file=']);

    expect({ exitCode, calls }).toEqual({ exitCode: 2, calls: [] });
    expect(stderr.join('')).toEndWith(`${usageLine}\n`);
  });

  it.each([
    ['--token-file with no value', ['agents', '--token-file']],
    ['--token-file twice', ['agents', '--token-file', '/a', '--token-file', '/b']],
    ['both body flags', ['send', '--body-stdin', '--body-file', '/b']],
    ['--body-file twice', ['send', '--body-file', '/a', '--body-file', '/b']],
    ['a body flag and a body in the JSON', ['send', '{"body":"x"}', '--body-stdin']],
  ])('refuses %s with the usage', async (_case, args) => {
    const exitCode = await run(args);

    expect({ exitCode, calls }).toEqual({ exitCode: 2, calls: [] });
    expect(stderr.join('')).toEndWith(`${usageLine}\n`);
  });

  it.each([[['--token=SECRET']], [['--token', 'SECRET']]])(
    'refuses a token on the command line without repeating it: %j',
    async (flag: string[]) => {
      const exitCode = await run(['agents', ...flag]);

      expect({ exitCode, calls }).toEqual({ exitCode: 2, calls: [] });
      expect(stderr.join('')).not.toContain('SECRET');
      expect(stderr.join('')).toEndWith(`${usageLine}\n`);
    },
  );
});
