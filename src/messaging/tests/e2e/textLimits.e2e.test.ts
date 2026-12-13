import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { refusalOf, successOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

describe('The unit of the text limits', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('advertises no maxLength, which counts code points, and names UTF-16 code units instead', async () => {
    const client = await connectAgent(daemon, await register('limit-lister'), 'modern');

    const { tools } = await client.listTools();

    for (const [tool, argument] of Object.entries({
      send: 'body',
      reply: 'body',
      search: 'text',
    })) {
      const property = Object(
        Object(tools.find((candidate) => candidate.name === tool)?.inputSchema.properties)[
          argument
        ],
      );
      expect(property.maxLength).toBeUndefined();
      expect(property.description).toContain('UTF-16 code units');
    }
    await client.close();
  });

  it('counts an emoji as two units: 10,000 fit in a body and 10,001 do not', async () => {
    const client = await connectAgent(daemon, await register('limit-sender'), 'modern');
    await register('limit-receiver');
    const send = async (body: string) =>
      client.callTool({ name: 'send', arguments: { to: 'limit-receiver', kind: 'note', body } });

    expect(successOf(await send('😀'.repeat(10_000)))).toMatchObject({ to: 'limit-receiver' });
    expect(refusalOf(await send('😀'.repeat(10_001)))).toMatchObject({
      code: 'body_too_long',
      limit: 20_000,
    });
    await client.close();
  });
});
