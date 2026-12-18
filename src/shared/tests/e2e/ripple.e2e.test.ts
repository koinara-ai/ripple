import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { version } from '../../../../package.json' with { type: 'json' };
import { e2eTimeoutMs } from './daemonProcess';

setDefaultTimeout(e2eTimeoutMs);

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
    expect(result.stdout).toContain(
      'serve [--config <path>] [--port <n>] [--data-dir <path>] [--wake herdr|claude-code|opencode|in-session]...',
    );
    expect(result.stdout).toContain('config check [--config <path>]');
    expect(result.stdout).toContain('apply [--config <path>] [--dry-run] [--prune]');
    expect(result.stdout).toContain('agent add <name>');
    expect(result.stdout).toContain('inspect message <id>');
    expect(result.stdout).toContain(
      'inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]',
    );
    expect(result.stdout).toContain('inspect conversation <id>');
    expect(result.stdout).toContain(
      'agent, hold, hook, inspect and waiting commands take --config <path>',
    );
    expect(result.stdout).toContain(
      '  agent list                               list the agents with their status and presence\n',
    );
    expect(result.stdout).toContain(
      '  watch                                    print every message as it is sent, from the last ten\n',
    );
    expect(result.stdout).toContain(
      "  agent contacts set <agent> <name>...     set an agent's contacts, the only agents it sees and sends to\n  agent contacts clear <agent>             clear an agent's contacts, so it reaches every agent not scoped\n  agent contacts show <agent>              print an agent's contacts\n",
    );
  });

  it('exits with a usage error for malformed agent and serve commands', async () => {
    const neverCreated = join(tmpdir(), `ripple-e2e-unused-${crypto.randomUUID()}`);
    const malformed = [
      ['agent', 'add'],
      ['agent', 'rename', 'x'],
      ['agent', 'add', 'a', 'b'],
      ['serve', '--bogus'],
      ['serve', '--port', 'http'],
      ['serve', '--port', '0', '--data-dir', neverCreated, '--wake', 'tmux'],
      ['serve', '--port', '0', '--data-dir', neverCreated, '--wake', ''],
      ['serve', '--port', '0', '--data-dir', neverCreated, '--wake', 'herdr', '--wake', 'herdr'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    expect(results.map((result) => result.exitCode)).toEqual([2, 2, 2, 2, 2, 2, 2, 2]);
    expect(results.map((result) => result.stderr.split('\n')[0])).toEqual([
      'usage: ripple agent add <name>',
      'usage: ripple agent add <name>',
      'usage: ripple agent add <name>',
      "Unknown option '--bogus'",
      '"http" is not a port: use a number from 0 to 65535',
      '--wake must be "herdr", "claude-code", "opencode" or "in-session".',
      '--wake must be "herdr", "claude-code", "opencode" or "in-session".',
      '--wake must not repeat "herdr".',
    ]);
    expect(results.at(-1)?.stderr.split('\n')[1]).toBe(
      'usage: ripple serve [--config <path>] [--port <n>] [--data-dir <path>] [--wake herdr|claude-code|opencode|in-session]...',
    );
    expect(existsSync(neverCreated)).toBe(false);
  });

  it('exits with a usage error for a config check or apply given an extra operand', async () => {
    const results = await Promise.all([
      runRipple(['config', 'check', 'extra']),
      runRipple(['apply', 'extra']),
    ]);

    expect(results).toEqual([
      {
        stdout: '',
        stderr:
          "Unexpected argument 'extra'. This command does not take positional arguments\nusage: ripple config check [--config <path>]\n",
        exitCode: 2,
      },
      {
        stdout: '',
        stderr:
          "Unexpected argument 'extra'. This command does not take positional arguments\nusage: ripple apply [--config <path>] [--dry-run] [--prune] [--rotate <name>]...\n",
        exitCode: 2,
      },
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
        '       ripple agent contacts set <agent> <name>...',
        '       ripple agent contacts clear <agent>',
        '       ripple agent contacts show <agent>',
        '',
      ].join('\n'),
    ]);
  });

  it('names the usage of an inspect subcommand whose operand is missing, or of all of them for another subcommand', async () => {
    const malformed = [
      ['inspect', 'inbox'],
      ['inspect', 'inbox', 'a', 'b'],
      ['inspect', 'message'],
      ['inspect'],
      ['inspect', 'outbox', 'a'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    const all = [
      'usage: ripple inspect inbox <agent>',
      '       ripple inspect message <id>',
      '       ripple inspect conversation <id>',
      '       ripple inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]',
      '',
    ].join('\n');
    expect(results).toEqual([
      { stdout: '', stderr: 'usage: ripple inspect inbox <agent>\n', exitCode: 2 },
      { stdout: '', stderr: 'usage: ripple inspect inbox <agent>\n', exitCode: 2 },
      { stdout: '', stderr: 'usage: ripple inspect message <id>\n', exitCode: 2 },
      { stdout: '', stderr: all, exitCode: 2 },
      { stdout: '', stderr: all, exitCode: 2 },
    ]);
  });

  it('names the usage of inspect search for a missing agent or a second operand', async () => {
    const malformed = [
      ['inspect', 'search'],
      ['inspect', 'search', '--text', 'parser'],
      ['inspect', 'search', 'a', 'b'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    const usage =
      'usage: ripple inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]\n';
    expect(results).toEqual(malformed.map(() => ({ stdout: '', stderr: usage, exitCode: 2 })));
  });

  it('says why inspect search cannot read its options before the usage, such as a dash-led text', async () => {
    const malformed = [
      ['inspect', 'search', 'a', '--text', '-1 regression'],
      ['inspect', 'search', 'a', '--query', 'parser'],
      ['inspect', 'search', 'a', '--text'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    const usage =
      'usage: ripple inspect search <agent> [--text <words>] [--from <agent>] [--kind <kind>]\n';
    expect(results.map((result) => result.exitCode)).toEqual([2, 2, 2]);
    expect(results.map((result) => result.stderr.endsWith(`\n${usage}`))).toEqual([
      true,
      true,
      true,
    ]);
    expect(results[0]?.stderr).toContain('--text=-XYZ');
  });

  it('says why serve, config check, apply and skill install cannot read their options, before the usage', async () => {
    const malformed = [
      ['serve', '--port'],
      ['config', 'check', '--bogus'],
      ['apply', '--bogus'],
      ['skill', 'install', '--bogus'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    expect(results.map((result) => result.exitCode)).toEqual([2, 2, 2, 2]);
    expect(results.map((result) => result.stderr.split('\n').length)).toEqual([3, 3, 3, 3]);
    expect(results.map((result) => result.stderr.split('\n')[0])).toEqual([
      "Option '--port <value>' argument missing",
      "Unknown option '--bogus'",
      "Unknown option '--bogus'",
      "Unknown option '--bogus'",
    ]);
  });
});
