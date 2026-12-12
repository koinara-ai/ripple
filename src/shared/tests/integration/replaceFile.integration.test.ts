import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as fs from 'node:fs/promises';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { replaceFile } from '@/shared/infrastructure/temporaryPath';

describe('Replacing a file', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-replace-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('flushes and closes the new file before it renames it into place', async () => {
    const steps: string[] = [];
    const open = fs.open;
    const opening = spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...(args as Parameters<typeof open>));
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        steps.push('sync');
        await sync();
      };
      const close = handle.close.bind(handle);
      handle.close = async () => {
        steps.push('close');
        await close();
      };
      return handle;
    });
    const rename = fs.rename;
    const renaming = spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      steps.push('rename');
      await rename(from, to);
    });

    await replaceFile(join(folder, 'config.json'), '{}\n', { mode: 0o600 }).finally(() => {
      opening.mockRestore();
      renaming.mockRestore();
    });

    expect(steps).toEqual(['sync', 'close', 'rename']);
  });

  it('writes the content at the mode it is given', async () => {
    const path = join(folder, 'config.json');

    await replaceFile(path, '{}\n', { mode: 0o600 });

    expect(await readFile(path, 'utf8')).toBe('{}\n');
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });
});
