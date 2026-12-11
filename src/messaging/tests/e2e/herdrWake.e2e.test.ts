import { afterEach, describe, expect, it } from 'bun:test';
import { type ScriptedHerdr, startScriptedHerdr } from '@/messaging/tests/fakes/ScriptedHerdr';
import {
  connectAgent,
  operatorEnvironment,
  type RunningDaemon,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';

let daemon: RunningDaemon | undefined;
let herdr: ScriptedHerdr | undefined;
afterEach(async () => {
  await daemon?.stop();
  herdr?.stop();
});

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

describe('Waking an idle agent through Herdr', () => {
  it('types a pointer into the pane of an idle agent when news arrives for it', async () => {
    herdr = startScriptedHerdr(({ method }) =>
      method === 'pane.get'
        ? { result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: 'idle' } } }
        : { result: { type: 'agent_prompted' } },
    );
    daemon = await startDaemon(undefined, {
      args: ['--wake', 'herdr'],
      environment: { HERDR_SOCKET_PATH: herdr.path },
    });
    const running = daemon;
    const register = async (name: string) =>
      (await runRipple(['agent', 'add', name], operatorEnvironment(running))).stdout.trim();
    const coordinator = await connectAgent(running, await register('coordinator'), 'modern');
    await connectAgent(running, await register('builder'), 'modern', {
      'Ripple-Herdr-Pane': 'w1:p2',
    });

    await coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body: 'Build the parser.' },
    });
    await settle(() => herdr?.requests.some(({ method }) => method === 'agent.prompt') === true);

    expect(herdr.requests.find(({ method }) => method === 'agent.prompt')?.params).toEqual({
      target: 'w1:p2',
      text: '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    });
  });
  it('refuses a wake path it does not know, with a usage error', async () => {
    const result = await runRipple(['serve', '--port', '0', '--wake', 'tmux']);

    expect(result.exitCode).toBe(2);
    expect(result.stderr.split('\n')[0]).toBe(
      'usage: ripple serve [--config <path>] [--port <n>] [--data-dir <path>] [--wake herdr]',
    );
  });
});
