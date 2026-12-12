import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  connectAgent,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { successOf } from './toolCalls';

// The guide's example, run as the page shows it, so an edit that breaks it fails the build.

const repository = join(import.meta.dir, '..', '..', '..', '..');
const guide = join(
  repository,
  'website',
  'src',
  'content',
  'docs',
  'guides',
  'call-the-tools-from-your-own-code.md',
);
const exampleBlock = /```ts title="ask\.ts"\n([\s\S]*?)\n```/;

describe("The guide's example for calling the tools from your own code", () => {
  let daemon: RunningDaemon;
  let scratch: string;
  let example: ReturnType<typeof Bun.spawn> | undefined;

  beforeAll(async () => {
    daemon = await startDaemon();
    scratch = await mkdtemp(join(tmpdir(), 'ripple-guide-'));
    await symlink(join(repository, 'node_modules'), join(scratch, 'node_modules'));
  });

  afterAll(async () => {
    example?.kill();
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
    await rm(scratch, { recursive: true, force: true });
  });

  it('asks the reviewer, prints its answer once it arrives, and ends', async () => {
    const page = await readFile(guide, 'utf8');
    const code = exampleBlock.exec(page)?.[1];
    expect(code).toBeDefined();
    await writeFile(join(scratch, 'ask.ts'), code ?? '');
    const register = async (name: string) =>
      (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
    const reviewer = await connectAgent(daemon, await register('reviewer'), 'modern');
    const builderToken = await register('builder');

    example = Bun.spawn([process.execPath, 'ask.ts'], {
      cwd: scratch,
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, RIPPLE_PORT: String(daemon.port), RIPPLE_TOKEN: builderToken },
    });
    const news = successOf(
      await reviewer.callTool({ name: 'wait', arguments: { timeout_seconds: 3 } }),
    ) as { messages: { id: string; kind: string }[] };
    const [question] = news.messages;
    expect(question?.kind).toBe('question');
    await reviewer.callTool({
      name: 'reply',
      arguments: { message: question?.id, kind: 'answer', body: 'The fast one.' },
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(example.stdout as ReadableStream).text(),
      new Response(example.stderr as ReadableStream).text(),
      example.exited,
    ]);

    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
    expect(stdout).toContain('Acting as builder on Ripple ');
    expect(stdout).toContain('answer from reviewer: The fast one.');
    await reviewer.close();
  });
});
