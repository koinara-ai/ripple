import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { preparePrivateDataDirectory } from '@/shared/infrastructure/daemon/preparePrivateDataDirectory';

const modeOf = async (path: string) => (await stat(path)).mode & 0o777;

describe('The private data directory', () => {
  let parent: string;

  beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'ripple-data-'));
  });

  afterEach(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  it('is created with mode 700 when it is missing', async () => {
    const directory = join(parent, 'nested', 'ripple');

    await preparePrivateDataDirectory(directory);

    expect(await modeOf(directory)).toBe(0o700);
  });

  it('is accepted when it already exists and only its owner can use it', async () => {
    const directory = join(parent, 'ripple');
    await mkdir(directory, { mode: 0o700 });

    const prepare = preparePrivateDataDirectory(directory);

    await expect(prepare).resolves.toBeUndefined();
  });

  it('is refused when it is open to other users, with the fix in the message', async () => {
    const directory = join(parent, 'ripple');
    await mkdir(directory);
    await chmod(directory, 0o755);

    const prepare = preparePrivateDataDirectory(directory);

    await expect(prepare).rejects.toThrow(
      `The data directory ${directory} is open to other users (mode 755). Run chmod 700 ${directory}, then start ripple serve again.`,
    );
  });
});

describe('The operator token', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-operator-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('is rpo_ followed by 43 base64url characters', () => {
    const token = OperatorToken.generate();

    const text = token.toPrimitives();

    expect(text).toMatch(/^rpo_[A-Za-z0-9_-]{43}$/);
  });

  it('is written to operator.token with the port on the next line, with mode 600', async () => {
    const token = OperatorToken.generate();

    await token.writeTo(directory, 51234);

    const path = join(directory, 'operator.token');
    expect(await readFile(path, 'utf8')).toBe(`${token.toPrimitives()}\n51234\n`);
    expect(await modeOf(path)).toBe(0o600);
  });

  it('matches only the exact token it was generated as', () => {
    const token = OperatorToken.generate();

    const matches = [
      token.matches(token.toPrimitives()),
      token.matches(OperatorToken.generate().toPrimitives()),
      token.matches(''),
    ];

    expect(matches).toEqual([true, false, false]);
  });
});
