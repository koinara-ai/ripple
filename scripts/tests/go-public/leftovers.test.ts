import { describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeLeftovers } from '../../go-public/leftovers';

describe('removeLeftovers', () => {
  it('removes the audit directories a killed run left, and nothing else', async () => {
    const root = await mkdtemp(join(tmpdir(), 'leftovers-test-'));
    await mkdir(join(root, 'ripple-go-public-abc', 'mirror'), { recursive: true });
    await writeFile(join(root, 'ripple-go-public-abc', 'mirror', 'log'), 'x');
    await mkdir(join(root, 'ripple-go-public-def'));
    await mkdir(join(root, 'other-directory'));

    const removed = await removeLeftovers(root);

    expect(removed.sort()).toEqual(['ripple-go-public-abc', 'ripple-go-public-def']);
    expect(await readdir(root)).toEqual(['other-directory']);
    await rm(root, { recursive: true, force: true });
  });

  it('answers nothing for a folder with no leftover', async () => {
    const root = await mkdtemp(join(tmpdir(), 'leftovers-test-'));

    expect(await removeLeftovers(root)).toEqual([]);
    await rm(root, { recursive: true, force: true });
  });
});
