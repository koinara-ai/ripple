import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { AgentCommandHandler } from '@/messaging/infrastructure/cli/AgentCommandHandler';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { readOnceSettled } from '@/shared/tests/e2e/daemonProcess';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';

// The commands against the daemon's real request handler, served in this process.
describe('The agent commands', () => {
  let daemon: InProcessDaemon;
  const commands = () =>
    new AgentCommandHandler(new DaemonClient(daemon.dataDirectory, daemon.port, version));
  const askOf = async (asker: string, to: string, count: number) => {
    const client = await connectInProcess(daemon, await daemon.addAgent(asker));
    for (let index = 0; index < count; index += 1) {
      await client.callTool({
        name: 'send',
        arguments: { to, kind: 'question', body: `Question ${index}?` },
      });
    }
    return client;
  };

  beforeEach(async () => {
    daemon = await startInProcessDaemon();
  });

  afterEach(async () => {
    await daemon.stop();
  });

  it('add an agent by sending its name, and print its token once', async () => {
    const added = await commands().add('builder-1');

    expect(added).toEqual({
      stdout: expect.stringMatching(/^rpl_\S+\n$/),
      stderr:
        "Registered builder-1. Its token is shown only this once: put it in the agent's MCP configuration as the header Authorization: Bearer <token>.\n",
    });
  });

  it('rotate the token of an agent and print the new one', async () => {
    const added = await commands().add('builder-1');

    const rotated = await commands().rotate('builder-1');

    expect(rotated).toEqual({
      stdout: expect.stringMatching(/^rpl_\S+\n$/),
      stderr:
        "Rotated the token of builder-1. The old token stopped working: put the new one in the agent's MCP configuration and reconnect it.\n",
    });
    expect(rotated.stdout).not.toBe(added.stdout);
  });

  it('say a removal abandoned nothing, then that the agent was already removed', async () => {
    await commands().add('builder-1');

    const outputs = [await commands().remove('builder-1'), await commands().remove('builder-1')];

    expect(outputs).toEqual([
      { stdout: 'Removed builder-1.\n', stderr: '' },
      { stdout: 'builder-1 was already removed.\n', stderr: '' },
    ]);
  });

  it('say how many pending questions a removal abandoned', async () => {
    await daemon.addAgent('builder-1');
    await daemon.addAgent('builder-3');
    const asker = await askOf('asker', 'builder-1', 1);
    await asker.callTool({
      name: 'send',
      arguments: { to: 'builder-3', kind: 'question', body: 'a?' },
    });
    await asker.callTool({
      name: 'send',
      arguments: { to: 'builder-3', kind: 'question', body: 'b?' },
    });
    await asker.callTool({
      name: 'send',
      arguments: { to: 'builder-3', kind: 'question', body: 'c?' },
    });
    await asker.close();

    const outputs = [await commands().remove('builder-1'), await commands().remove('builder-3')];

    expect(outputs.map((output) => output.stdout)).toEqual([
      'Removed builder-1 and abandoned 1 pending question.\n',
      'Removed builder-3 and abandoned 3 pending questions.\n',
    ]);
  });

  it('say there are no agents yet', async () => {
    const listed = await commands().list();

    expect(listed).toEqual({
      stdout: '',
      stderr: 'No agents yet. Register one with ripple agent add <name>.\n',
    });
  });

  it('list when each agent was last seen, or never, and whether it is waiting', async () => {
    const waiter = await askOf('waiter', 'idle', 0);
    await daemon.addAgent('idle');
    await commands().remove('idle');
    const waiting = waiter.callTool({ name: 'wait', arguments: { timeout_seconds: 5 } });

    const listed = await readOnceSettled(
      () => commands().list(),
      (output) => output.stdout.includes('yes'),
      2_000,
    );
    // A note ends the wait at once.
    const nudger = await askOf('nudger', 'waiter', 0);
    await nudger.callTool({ name: 'send', arguments: { to: 'waiter', kind: 'note', body: 'Up.' } });
    await waiting;
    await waiter.close();
    await nudger.close();

    expect(listed.stderr).toBe('');
    expect(listed.stdout.split('\n')).toEqual([
      'NAME    STATUS   LAST SEEN                 WAITING',
      'idle    removed  never                     no',
      expect.stringMatching(/^waiter {2}active {3}\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z {2}yes$/),
      '',
    ]);
  });
});
