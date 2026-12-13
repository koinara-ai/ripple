import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAgentToken } from '@/messaging/infrastructure/cli/agentTokenSource';
import { Maybe } from '@/shared/domain/Maybe';

// Real files, of every kind a path can name: the token file is written by another process.
describe('Reading the agent token of ripple call', () => {
  let directory: string;
  const fileToken = `rpl_${'f'.repeat(43)}`;
  const environmentToken = `rpl_${'e'.repeat(43)}`;
  const platform = process.platform === 'win32' ? 'linux' : process.platform;

  const fileHolding = async (text: string, mode = 0o600) => {
    const path = join(directory, 'agent.token');
    await writeFile(path, text);
    await chmod(path, mode);
    return path;
  };

  const read = (tokenFile: string | undefined, environment: Record<string, string> = {}) =>
    readAgentToken({ tokenFile: Maybe.fromNullable(tokenFile), environment, platform });

  const notRegular = (path: string) =>
    `The token file ${path} is not a regular file: nothing was sent.`;

  const refusalOfFile = (path: string) =>
    `The token file ${path} does not hold an agent token (rpl_ and 43 more characters): nothing was sent.`;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-token-'));
  });

  afterEach(async () => {
    await chmod(join(directory, 'agent.token'), 0o600).catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  });

  it('reads the token of a private file', async () => {
    const path = await fileHolding(`${fileToken}\n`);

    const token = await read(path);

    expect(token).toBe(fileToken);
  });

  it('prefers the token file to RIPPLE_TOKEN', async () => {
    const path = await fileHolding(`${fileToken}\n`);

    const token = await read(path, { RIPPLE_TOKEN: environmentToken });

    expect(token).toBe(fileToken);
  });

  it('reads RIPPLE_TOKEN without a token file', async () => {
    const token = await read(undefined, { RIPPLE_TOKEN: environmentToken });

    expect(token).toBe(environmentToken);
  });

  it.each([
    ['no RIPPLE_TOKEN', {}],
    ['an empty RIPPLE_TOKEN', { RIPPLE_TOKEN: '' }],
  ])('asks for a token with %s', async (_case, environment) => {
    const reading = read(undefined, environment);

    await expect(reading).rejects.toMatchObject({
      exitCode: 2,
      message: 'ripple call needs an agent token: set RIPPLE_TOKEN or pass --token-file <path>.',
    });
  });

  it.each([
    ['the operator token', `rpo_${'o'.repeat(43)}`],
    ['a token with a newline', `${environmentToken}\n`],
    ['a short token', environmentToken.slice(1)],
  ])('refuses %s in RIPPLE_TOKEN without naming it', async (_case, value) => {
    const reading = read(undefined, { RIPPLE_TOKEN: value });

    await expect(reading).rejects.toMatchObject({
      exitCode: 2,
      message:
        'RIPPLE_TOKEN does not hold an agent token (rpl_ and 43 more characters): nothing was sent.',
    });
  });

  it('refuses a file of another secret without echoing it', async () => {
    const path = await fileHolding(`rpo_${'o'.repeat(43)}\n7475\n`);

    const reading = read(path, { RIPPLE_TOKEN: environmentToken });

    await expect(reading).rejects.toMatchObject({ exitCode: 2, message: refusalOfFile(path) });
  });

  // Group and others may read these (a directory of mode 0755, files of 0644), so one read past the
  // kind or size check shows as the mode refusal instead.
  it('refuses a directory without reading it', async () => {
    const path = join(directory, 'agent.token');
    await mkdir(path, { mode: 0o755 });

    const reading = read(path);

    await expect(reading).rejects.toMatchObject({ exitCode: 2, message: notRegular(path) });
  });

  it('refuses a device that never ends', async () => {
    const reading = read('/dev/zero');

    await expect(reading).rejects.toMatchObject({
      exitCode: 2,
      message: notRegular('/dev/zero'),
    });
  });

  it('refuses a file over 1 KiB without reading it', async () => {
    const path = await fileHolding('a'.repeat(1025), 0o644);

    const reading = read(path);

    await expect(reading).rejects.toMatchObject({ exitCode: 2, message: refusalOfFile(path) });
  });

  it('lets a file of exactly 1 KiB past the size check, to its mode', async () => {
    const path = await fileHolding('a'.repeat(1024), 0o644);

    const reading = read(path);

    await expect(reading).rejects.toMatchObject({ exitCode: 1 });
  });

  it('names a path it cannot find', async () => {
    const path = join(directory, 'missing.token');

    const reading = read(path, { RIPPLE_TOKEN: environmentToken });

    await expect(reading).rejects.toMatchObject({
      exitCode: 1,
      message: expect.stringMatching(new RegExp(`^Cannot read ${path}: .*ENOENT`)),
    });
  });

  it.skipIf(process.getuid?.() === 0)('names a file it may not read', async () => {
    const path = await fileHolding(`${fileToken}\n`, 0o000);

    const reading = read(path);

    await expect(reading).rejects.toMatchObject({
      exitCode: 1,
      message: expect.stringMatching(new RegExp(`^Cannot read ${path}: .*EACCES`)),
    });
  });

  it.each([
    ['640', 0o640],
    ['604', 0o604],
    ['660', 0o660],
  ])('refuses a file open to other users, mode %s', async (octal, mode) => {
    const path = await fileHolding(`${fileToken}\n`, mode);

    const reading = read(path);

    await expect(reading).rejects.toMatchObject({
      exitCode: 1,
      message: `The token file ${path} is open to other users (mode ${octal}). Run chmod 600 ${path}, then run the command again.`,
    });
  });

  it.skipIf(process.platform === 'win32')(
    'closes every file it opens, read or refused',
    async () => {
      const valid = await fileHolding(`${fileToken}\n`);
      const open = async () => (await readdir('/dev/fd')).length;
      const before = await open();

      await read(valid);
      await chmod(valid, 0o644);
      await read(valid).catch(() => undefined);

      expect(await open()).toBe(before);
    },
  );

  it('checks no mode on Windows', async () => {
    const path = await fileHolding(`${fileToken}\n`, 0o644);

    const token = await readAgentToken({
      tokenFile: Maybe.some(path),
      environment: {},
      platform: 'win32',
    });

    expect(token).toBe(fileToken);
  });
});
