import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');
const directories: string[] = [];

// Lints one planted file with only the daemon-log plugin, and returns the lines it flags.
const flaggedLines = async (source: string): Promise<number[]> => {
  const directory = await mkdtemp(join(tmpdir(), 'daemon-log-'));
  directories.push(directory);
  await writeFile(
    join(directory, 'biome.json'),
    JSON.stringify({ plugins: [join(root, 'biome-plugins', 'daemon-log.grit')] }),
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

describe('The daemon-log lint rule', () => {
  it.each([
    ['a console call', 'console.error(text);'],
    ['an indexed console call', "console['error'](text);"],
    ['a destructured console', 'const { error } = console;'],
    ['globalThis.console', 'globalThis.console.error(text);'],
    ['a write to process.stderr', 'process.stderr.write(text);'],
    ['a write to process.stdout', 'process.stdout.write(text);'],
    ['Bun.stderr', 'Bun.write(Bun.stderr, text);'],
    ['Bun.stdout', 'Bun.stdout.writer();'],
    ['an indexed process stream', "process['stderr'].write(text);"],
    ['globalThis.process.stderr', 'globalThis.process.stderr.write(text);'],
    ['a destructuring of process', 'const { stdout: out } = process;'],
  ])('flags %s', async (_case, line) => {
    expect(await flaggedLines(`export const log = (text: string) => {\n  ${line}\n};\n`)).toEqual([
      2,
    ]);
  });

  it('passes a line written through logLine', async () => {
    expect(
      await flaggedLines(
        "import { logLine } from './daemonLog';\nexport const log = (text: string) => logLine(text);\n",
      ),
    ).toEqual([]);
  });

  it('applies to the daemon source only, outside the CLI, the OMP extension, the entry point, the writer and the tests', async () => {
    const configuration = JSON.parse(await readFile(join(root, 'biome.json'), 'utf8'));

    const plugin = configuration.plugins.find(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        (entry as { path?: string }).path === './biome-plugins/daemon-log.grit',
    );

    expect(plugin.includes).toEqual([
      'src/**/*.ts',
      '!src/**/tests/**',
      '!src/**/infrastructure/cli/**',
      '!src/main.ts',
      '!src/wake/infrastructure/adapters/omp/ripple.ts',
      '!src/shared/infrastructure/daemon/daemonLog.ts',
    ]);
  });
});
