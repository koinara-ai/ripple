import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { version } from '../../../../package.json' with { type: 'json' };

const entryPoint = join(import.meta.dir, '..', '..', '..', 'main.ts');

const runRipple = async (args: string[]) => {
  const child = Bun.spawn([process.execPath, entryPoint, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
};

describe('ripple', () => {
  it('prints the bare package version and exits successfully for --version', async () => {
    const args = ['--version'];

    const result = await runRipple(args);

    expect(result).toEqual({ stdout: `${version}\n`, stderr: '', exitCode: 0 });
  });

  it('prints usage to stderr and exits with a usage error when no command is given', async () => {
    const args: string[] = [];

    const result = await runRipple(args);

    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('usage: ripple');
    expect(result.exitCode).toBe(2);
  });

  it('prints usage to stderr and exits with a usage error for an unknown command', async () => {
    const args = ['--verison'];

    const result = await runRipple(args);

    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('usage: ripple');
    expect(result.exitCode).toBe(2);
  });

  it('prints the list of commands on stdout for --help', async () => {
    const args = ['--help'];

    const result = await runRipple(args);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('serve [--config <path>] [--port <n>] [--data-dir <path>]');
    expect(result.stdout).toContain('config check [--config <path>]');
    expect(result.stdout).toContain('apply [--config <path>] [--dry-run] [--prune]');
    expect(result.stdout).toContain('agent add <name>');
    expect(result.stdout).toContain('inspect message <id>');
  });

  it('exits with a usage error for malformed agent and serve commands', async () => {
    const malformed = [
      ['agent', 'add'],
      ['agent', 'rename', 'x'],
      ['agent', 'add', 'a', 'b'],
      ['serve', '--bogus'],
      ['serve', '--port', 'http'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    expect(results.map((result) => result.exitCode)).toEqual([2, 2, 2, 2, 2]);
    expect(results.map((result) => result.stderr.split('\n')[0])).toEqual([
      'usage: ripple agent add <name>',
      'usage: ripple agent add <name>',
      'usage: ripple agent add <name>',
      'usage: ripple serve [--config <path>] [--port <n>] [--data-dir <path>] [--wake herdr]',
      '"http" is not a port: use a number from 0 to 65535',
    ]);
  });

  it('names the usage of the agent subcommand given, or of all of them for an unknown one', async () => {
    const malformed = [
      ['agent', 'rotate'],
      ['agent', 'remove', 'a', 'b'],
      ['agent', 'list', 'extra'],
      ['agent'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    expect(results.map((result) => result.exitCode)).toEqual([2, 2, 2, 2]);
    expect(results.map((result) => result.stderr)).toEqual([
      'usage: ripple agent rotate <name>\n',
      'usage: ripple agent remove <name>\n',
      'usage: ripple agent list\n',
      [
        'usage: ripple agent add <name>',
        '       ripple agent rotate <name>',
        '       ripple agent remove <name>',
        '       ripple agent list',
        '',
      ].join('\n'),
    ]);
  });

  it('names the usage of an inspect subcommand whose operand is missing, or of both for another subcommand', async () => {
    const malformed = [
      ['inspect', 'inbox'],
      ['inspect', 'inbox', 'a', 'b'],
      ['inspect', 'message'],
      ['inspect'],
      ['inspect', 'outbox', 'a'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    const both = 'usage: ripple inspect inbox <agent>\n       ripple inspect message <id>\n';
    expect(results).toEqual([
      { stdout: '', stderr: 'usage: ripple inspect inbox <agent>\n', exitCode: 2 },
      { stdout: '', stderr: 'usage: ripple inspect inbox <agent>\n', exitCode: 2 },
      { stdout: '', stderr: 'usage: ripple inspect message <id>\n', exitCode: 2 },
      { stdout: '', stderr: both, exitCode: 2 },
      { stdout: '', stderr: both, exitCode: 2 },
    ]);
  });
});
