import { beforeAll, describe, expect, it } from 'bun:test';
import { appendFileSync } from 'node:fs';
import { startDaemon } from '@/shared/tests/e2e/daemonProcess';

// Run by stopsSpawnedChildren.e2e.test.ts as a nested `bun test`: each case starts a daemon,
// records its pid in RIPPLE_PIDS_FILE and never stops it.
const record = (pid: number) => appendFileSync(process.env.RIPPLE_PIDS_FILE ?? '', `${pid}\n`);

describe('daemons a test never stops', () => {
  beforeAll(async () => {
    record((await startDaemon()).pid);
  });

  it('fails an assertion', async () => {
    record((await startDaemon()).pid);

    expect('failed').toBe('passed');
  });

  it(
    'times out',
    async () => {
      record((await startDaemon()).pid);
      await Bun.sleep(60_000);
    },
    { timeout: 5_000 },
  );
});
