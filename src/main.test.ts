import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import packageJson from '../package.json' with { type: 'json' };

describe('ripple', () => {
  it('prints the bare package version for --version', async () => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'main.ts'), '--version'], {
      stdout: 'pipe',
    });

    const output = await new Response(child.stdout).text();

    expect(output).toBe(`${packageJson.version}\n`);
  });
});
