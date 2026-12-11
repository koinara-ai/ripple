import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DaemonClient } from '../../../shared/infrastructure/cli/DaemonClient';
import { AgentCommandHandler } from '../../infrastructure/cli/AgentCommandHandler';

// A stand-in daemon answers what a later version of the daemon can answer; the client is real.
describe('The agent commands', () => {
  let directory: string;
  let removal: Record<string, unknown>;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => Response.json(removal),
  });

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-commands-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n`);
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  });

  it('say how many pending questions a removal abandoned', async () => {
    const commands = new AgentCommandHandler(
      new DaemonClient(directory, server.port ?? 0, '1.2.3'),
    );
    const outputs: string[] = [];

    for (const abandoned of [1, 3]) {
      removal = { name: 'builder-1', abandoned, already_removed: false };
      outputs.push((await commands.remove('builder-1')).stdout);
    }

    expect(outputs).toEqual([
      'Removed builder-1 and abandoned 1 pending question.\n',
      'Removed builder-1 and abandoned 3 pending questions.\n',
    ]);
  });
});
