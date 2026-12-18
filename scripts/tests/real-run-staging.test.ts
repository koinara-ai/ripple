import { describe, expect, it } from 'bun:test';
import { realpath, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { relative } from 'node:path';
import { failedEvidenceIn, stagedPlaces, stageRun } from '../real-run-staging';

describe('The real run staging', () => {
  it('puts every folder of the run inside one folder', () => {
    const places = stagedPlaces('/tmp/run');

    for (const path of Object.values(places)) {
      expect(relative('/tmp/run', path).startsWith('..')).toBe(false);
    }
    expect(places.workspace).not.toBe(places.runDirectory);
  });
  it('keeps a failed run evidence in the checkout, not in the run folder', () => {
    expect(failedEvidenceIn('/repo', '2026-12-18T10-00-00.000Z')).toBe(
      '/repo/dist/real-run/2026-12-18T10-00-00.000Z/evidence',
    );
  });
  it('stages under the real path of the temporary directory and removes the folder', async () => {
    const run = await stageRun();

    expect(run.folder.startsWith(await realpath(tmpdir()))).toBe(true);
    expect((await stat(run.folder)).isDirectory()).toBe(true);
    await run.remove();
    await expect(stat(run.folder)).rejects.toThrow();
  });
  it('removes a folder that is already gone without failing', async () => {
    const run = await stageRun();
    await run.remove();

    await expect(run.remove()).resolves.toBeUndefined();
  });
});
