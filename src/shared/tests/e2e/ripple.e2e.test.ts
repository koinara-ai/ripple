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
});
