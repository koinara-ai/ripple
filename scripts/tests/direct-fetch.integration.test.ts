import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');
const directories: string[] = [];

// Lints one planted file with only the direct-fetch plugin, and returns the lines it flags.
const flaggedLines = async (source: string): Promise<number[]> => {
  const directory = await mkdtemp(join(tmpdir(), 'direct-fetch-'));
  directories.push(directory);
  await writeFile(
    join(directory, 'biome.json'),
    JSON.stringify({ plugins: [join(root, 'biome-plugins', 'direct-fetch.grit')] }),
  );
  await writeFile(join(directory, 'planted.ts'), source);
  const lint = Bun.spawn([join(root, 'node_modules', '.bin', 'biome'), 'lint', 'planted.ts'], {
    cwd: directory,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const output =
    (await new Response(lint.stdout).text()) + (await new Response(lint.stderr).text());
  await lint.exited;
  return [...output.matchAll(/planted\.ts:(\d+):\d+ plugin/g)].map((match) => Number(match[1]));
};

afterAll(async () => {
  await Promise.all(directories.map((directory) => rm(directory, { recursive: true })));
});

describe('The direct-fetch lint rule', () => {
  it('flags a fetch that sends headers without the three options', async () => {
    expect(
      await flaggedLines(
        "export const call = () => fetch('http://x', { headers: { authorization: 'Bearer t' } });\n",
      ),
    ).toEqual([1]);
  });

  it('flags a fetch that lacks only one of the three options', async () => {
    expect(
      await flaggedLines(
        "export const call = () => fetch('http://x', { proxy: false, keepalive: false, headers: {} });\n",
      ),
    ).toEqual([1]);
  });

  it('passes a fetch with the three options, and one that sends no headers', async () => {
    expect(
      await flaggedLines(
        [
          "export const direct = () => fetch('http://x', { proxy: false, keepalive: false, verbose: false, headers: {} });",
          "export const plain = () => fetch('http://x', { method: 'GET' });",
          '',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('flags an MCP transport given no fetch, and passes one given its own', async () => {
    expect(
      await flaggedLines(
        [
          "import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';",
          "export const bare = new StreamableHTTPClientTransport(new URL('http://x'), { requestInit: {} });",
          "export const own = new StreamableHTTPClientTransport(new URL('http://x'), { fetch: globalThis.fetch });",
          '',
        ].join('\n'),
      ),
    ).toEqual([2]);
  });
});
