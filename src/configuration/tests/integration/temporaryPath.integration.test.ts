import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeOwnTemporaryFile } from '@/configuration/infrastructure/temporaryPath';

const failureWithCode = (code: string) => Object.assign(new Error(code), { code });

describe('The temporary file of a failed write', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-temporary-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('keeps a file that was already at the temporary path', async () => {
    const path = join(folder, '.mcp.json.planted.tmp');
    await writeFile(path, 'not ours');

    await removeOwnTemporaryFile(path, failureWithCode('EEXIST'));

    expect(await readdir(folder)).toEqual(['.mcp.json.planted.tmp']);
  });

  it('removes the temporary file of a failed write', async () => {
    const path = join(folder, '.mcp.json.ours.tmp');
    await writeFile(path, '{');

    await removeOwnTemporaryFile(path, failureWithCode('EXDEV'));

    expect(await readdir(folder)).toEqual([]);
  });

  it('lets a failure that created no temporary file through without a new one', async () => {
    const path = join(folder, '.mcp.json.never.tmp');

    const removing = removeOwnTemporaryFile(path, failureWithCode('EACCES'));

    await expect(removing).resolves.toBeUndefined();
    expect(await readdir(folder)).toEqual([]);
  });
});
