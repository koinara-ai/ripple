import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { serveStandInDaemon } from './standInDaemon';

// The real client asks a stand-in with a budget of three requests per test.
describe('The stand-in daemon', () => {
  let directory: string;
  const server = serveStandInDaemon(() => Response.json({ messages: [] }), 3);
  const client = () => new DaemonClient(directory, server.port ?? 0, '1.2.3');
  // Asks until the stand-in refuses, as a loop that never ends would, for at most ten requests.
  const askUntilRefused = async (): Promise<{ answered: number; refusal: unknown }> => {
    for (let answered = 0; answered < 10; answered += 1) {
      try {
        await client().messagesAfter(Maybe.none(), new AbortController().signal);
      } catch (refusal) {
        return { answered, refusal };
      }
    }
    return { answered: 10, refusal: undefined };
  };

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-stand-in-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n${server.port}\n`);
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  });

  it('answers the requests of a test within its budget, then refuses every one, which ends a loop', async () => {
    const { answered, refusal } = await askUntilRefused();

    expect(answered).toBe(3);
    expect(refusal).toBeInstanceOf(CommandFailure);
    expect(refusal).toMatchObject({
      message:
        'The stand-in daemon refused request 4: more than 3 in one test, so a request loop never ended.',
    });
  });

  it('starts its budget over in each test', async () => {
    const { answered } = await askUntilRefused();

    expect(answered).toBe(3);
  });
});
