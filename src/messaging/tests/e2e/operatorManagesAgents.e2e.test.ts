import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '../../../shared/tests/e2e/daemonProcess';

describe('The operator managing agents', () => {
  let daemon: RunningDaemon;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));

  beforeAll(async () => {
    daemon = await startDaemon();
    for (const name of ['coordinator', 'builder-1']) {
      await ripple('agent', 'add', name);
    }
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('lists the agents in name order with their status, under a header', async () => {
    const listed = await ripple('agent', 'list');

    expect(listed).toEqual({
      stdout: 'NAME         STATUS\nbuilder-1    active\ncoordinator  active\n',
      stderr: '',
      exitCode: 0,
    });
  });

  it.todo('rotates a token: the new one works and the old one is refused at once');
  it.todo(
    'removes an agent: its token is refused, agents shows it removed, its name is not reissued',
  );
  it.todo('says an agent was already removed, and refuses it a new token');
  it.todo('refuses an agent that does not exist, with exit 1');
});

describe('Listing agents before any is registered', () => {
  it('prints nothing on stdout and says how to register one', async () => {
    const daemon = await startDaemon();

    const listed = await runRipple(['agent', 'list'], operatorEnvironment(daemon));

    expect(listed).toEqual({
      stdout: '',
      stderr: 'No agents yet. Register one with ripple agent add <name>.\n',
      exitCode: 0,
    });
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });
});
