import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { OperatorAgentRegistry } from '@/configuration/infrastructure/adapters/OperatorAgentRegistry';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import {
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';

// The registry against the daemon's real request handler, served in this process.
describe("The daemon's agents through the operator API", () => {
  let daemon: InProcessDaemon;
  const registry = () =>
    new OperatorAgentRegistry(new DaemonClient(daemon.dataDirectory, daemon.port, version));

  beforeEach(async () => {
    daemon = await startInProcessDaemon();
  });

  afterEach(async () => {
    await daemon.stop();
  });

  it('registers a name and gives back its token', async () => {
    const token = await registry().register('builder-1');

    expect(token).toStartWith('rpl_');
  });

  it('lists the agents with their status', async () => {
    await registry().register('builder-1');
    await registry().register('builder-2');

    const agents = await registry().list();

    expect(agents).toEqual([
      { name: 'builder-1', status: 'active' },
      { name: 'builder-2', status: 'active' },
    ]);
  });

  it('rotates the token of an agent and gives back the new one', async () => {
    const registered = await registry().register('builder-1');

    const rotated = await registry().rotate('builder-1');

    expect(rotated).toStartWith('rpl_');
    expect(rotated).not.toBe(registered);
  });

  it('removes an agent, so that it lists as removed', async () => {
    await registry().register('stray');

    await registry().remove('stray');

    expect(await registry().list()).toEqual([{ name: 'stray', status: 'removed' }]);
  });
});
