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
import { successOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

// The operator asks a real daemon, through the CLI, what waits on someone.
describe('ripple waiting', () => {
  let daemon: RunningDaemon;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('lists a pending question in a table and as JSON, and refuses an extra argument', async () => {
    await ripple('agent', 'add', 'builder');
    const lead = await connectAgent(
      daemon,
      (await ripple('agent', 'add', 'lead')).stdout.trim(),
      'modern',
    );
    const { id } = successOf(
      await lead.callTool({
        name: 'send',
        arguments: { to: 'builder', kind: 'question', body: 'Which parser?' },
      }),
    );
    await lead.close();

    const table = await ripple('waiting');
    const json = await ripple('waiting', '--json');
    const extra = await ripple('waiting', 'extra');

    expect(table).toMatchObject({ exitCode: 0, stderr: '' });
    expect(table.stdout).toMatch(
      new RegExp(`\\n\\d+s +question +${id} +lead +builder +question\\n$`),
    );
    expect(json.exitCode).toBe(0);
    expect(JSON.parse(json.stdout).waiting).toEqual([
      expect.objectContaining({ id, waiting: 'question', from: 'lead', to: 'builder' }),
    ]);
    expect(extra).toMatchObject({ exitCode: 2, stderr: 'usage: ripple waiting [--json]\n' });
  });
});
