import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DaemonClient } from '../../../shared/infrastructure/cli/DaemonClient';
import { InspectCommandHandler } from '../../infrastructure/cli/InspectCommandHandler';

// A stand-in daemon answers question states that later slices produce; the client is real.
describe('The inspect commands', () => {
  let directory: string;
  const summary = (id: string, question: Record<string, string>) => ({
    id,
    kind: 'question',
    from: 'builder-1',
    to: 'coordinator',
    conversation: id,
    sent_at: '2026-12-11T09:30:12.345Z',
    state: 'read',
    question,
  });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () =>
      Response.json({
        agent: 'coordinator',
        messages: [
          summary('msg_0000000000000000000a', {
            state: 'answered',
            answer: 'msg_0000000000000000000b',
          }),
          summary('msg_0000000000000000000c', { state: 'abandoned', cause: 'withdrawn' }),
        ],
        open: 2,
      }),
  });

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-inspect-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n`);
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  });

  it('show an answered question with its answer, and an abandoned one as abandoned', async () => {
    const commands = new InspectCommandHandler(
      new DaemonClient(directory, server.port ?? 0, '1.2.3'),
    );

    const output = await commands.inspectInbox('coordinator');

    expect(output.stdout.split('\n').map((line) => line.split('  ').at(-1))).toEqual([
      'QUESTION',
      'answered by msg_0000000000000000000b',
      'abandoned',
      '',
    ]);
  });
});
