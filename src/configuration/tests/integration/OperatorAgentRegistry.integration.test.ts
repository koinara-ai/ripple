import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OperatorAgentRegistry } from '@/configuration/infrastructure/adapters/OperatorAgentRegistry';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';

type Request = { method: string; path: string; body: unknown };

// A stand-in daemon records each operator request and answers it; the client is real.
describe("The daemon's agents through the operator API", () => {
  let directory: string;
  let requests: Request[];
  let answer: Record<string, unknown>;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const text = await request.text();
      requests.push({
        method: request.method,
        path: new URL(request.url).pathname,
        body: text === '' ? undefined : JSON.parse(text),
      });
      return Response.json(answer);
    },
  });
  const registry = () =>
    new OperatorAgentRegistry(new DaemonClient(directory, server.port ?? 0, '1.2.3'));

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ripple-registry-'));
    await writeFile(join(directory, 'operator.token'), `rpo_${'A'.repeat(43)}\n${server.port}\n`);
  });

  beforeEach(() => {
    requests = [];
  });

  afterAll(async () => {
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  });

  it('lists the agents with their status', async () => {
    answer = {
      agents: [
        { name: 'builder-1', status: 'active' },
        { name: 'gone', status: 'removed' },
      ],
    };

    const agents = await registry().list();

    expect(agents).toEqual([
      { name: 'builder-1', status: 'active' },
      { name: 'gone', status: 'removed' },
    ]);
    expect(requests).toEqual([{ method: 'GET', path: '/operator/agents', body: undefined }]);
  });

  it('refuses an agent status that Ripple does not know', async () => {
    answer = { agents: [{ name: 'builder-1', status: 'paused' }] };

    const listing = registry().list();

    await expect(listing).rejects.toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon at http://127.0.0.1:${server.port} answered HTTP 200 without a Ripple body.`,
    });
  });

  it('registers a name and gives back its token', async () => {
    answer = { name: 'builder-1', token: 'rpl_new' };

    const token = await registry().register('builder-1');

    expect(token).toBe('rpl_new');
    expect(requests).toEqual([
      { method: 'POST', path: '/operator/agents', body: { name: 'builder-1' } },
    ]);
  });

  it('rotates the token of an agent and gives back the new one', async () => {
    answer = { name: 'builder-1', token: 'rpl_rotated' };

    const token = await registry().rotate('builder-1');

    expect(token).toBe('rpl_rotated');
    expect(requests).toEqual([
      { method: 'POST', path: '/operator/agents/builder-1/rotate', body: undefined },
    ]);
  });

  it('removes an agent', async () => {
    answer = { name: 'stray', abandoned: 0, already_removed: false };

    await registry().remove('stray');

    expect(requests).toEqual([
      { method: 'POST', path: '/operator/agents/stray/remove', body: undefined },
    ]);
  });
});
