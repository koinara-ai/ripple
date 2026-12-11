import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';

// A stand-in daemon on a free port answers each case; the client is the real one.
describe('The daemon client', () => {
  let directory: string;
  let answer: () => Response;
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => answer() });

  const createClient = () => new DaemonClient(directory, server.port ?? 0, '1.2.3');

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-client-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n`);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('names both versions and tells the operator to restart the daemon on a version mismatch', async () => {
    answer = () =>
      Response.json(
        { error: { code: 'version_mismatch', message: 'x', daemon: '1.0.0', client: '1.2.3' } },
        { status: 409 },
      );

    const send = createClient().send('GET', '/operator/agents');

    await expect(send).rejects.toMatchObject({
      exitCode: 1,
      message: `This ripple is 1.2.3, but the daemon at http://127.0.0.1:${server.port} runs 1.0.0. Restart the daemon with this binary: stop ripple serve, then start it again.`,
    });
  });

  it('points to RIPPLE_DATA_DIR and RIPPLE_PORT when the daemon refuses the operator token', async () => {
    answer = () =>
      Response.json({ error: { code: 'token_invalid', message: 'x' } }, { status: 401 });

    const send = createClient().send('GET', '/operator/agents');

    await expect(send).rejects.toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon at http://127.0.0.1:${server.port} refused the operator token from ${directory}. It runs on another data directory: set RIPPLE_DATA_DIR and RIPPLE_PORT to match it.`,
    });
  });

  it('refuses an answer that is not a Ripple body, whatever its status', async () => {
    const answers = [
      () => new Response('<html>', { status: 200 }),
      () => Response.json({}, { status: 500 }),
    ];

    const failures: unknown[] = [];
    for (const makeAnswer of answers) {
      answer = makeAnswer;
      failures.push(
        await createClient()
          .send('GET', '/operator/agents')
          .catch((error: unknown) => error),
      );
    }

    expect(failures).toMatchObject([
      {
        exitCode: 1,
        message: `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 200 without a Ripple body.`,
      },
      {
        exitCode: 1,
        message: `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 500 without a Ripple body.`,
      },
    ]);
  });

  it('passes on the daemon message of any other refusal', async () => {
    answer = () =>
      Response.json(
        { error: { code: 'agent_name_taken', message: 'The name is taken.' } },
        { status: 409 },
      );

    const send = createClient().send('POST', '/operator/agents', { name: 'x' });

    await expect(send).rejects.toMatchObject({ exitCode: 1, message: 'The name is taken.' });
  });
  it('names the real status when a success lacks a field the command reads', async () => {
    answer = () => Response.json({ name: 'builder-1' }, { status: 201 });
    const created = await createClient().send('POST', '/operator/agents', { name: 'builder-1' });

    const read = () => created.readText('token');

    expect(read).toThrow(
      new CommandFailure(
        `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 201 without a Ripple body.`,
        1,
      ),
    );
  });
});
