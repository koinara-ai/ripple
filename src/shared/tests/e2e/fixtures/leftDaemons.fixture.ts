import { beforeAll, describe, expect, it } from 'bun:test';
import { appendFileSync } from 'node:fs';
import { createDataDirectory, startDaemon } from '@/shared/tests/e2e/daemonProcess';

// Run by stopsSpawnedChildren.e2e.test.ts as a nested `bun test`: each case starts a daemon with
// the data directory it creates itself and one with a directory from createDataDirectory, records
// the pids in RIPPLE_PIDS_FILE and the directories in RIPPLE_DIRECTORIES_FILE, and never stops or
// removes any of them.
const start = async () => {
  const own = await startDaemon();
  const given = await createDataDirectory();
  const other = await startDaemon(given);
  appendFileSync(process.env.RIPPLE_PIDS_FILE ?? '', `${own.pid}\n${other.pid}\n`);
  appendFileSync(process.env.RIPPLE_DIRECTORIES_FILE ?? '', `${own.dataDirectory}\n${given}\n`);
};

describe('daemons a test never stops', () => {
  beforeAll(start);

  it('fails an assertion', async () => {
    await start();

    expect('failed').toBe('passed');
  });

  it(
    'times out',
    async () => {
      await start();
      await Bun.sleep(60_000);
    },
    { timeout: 5_000 },
  );
});
