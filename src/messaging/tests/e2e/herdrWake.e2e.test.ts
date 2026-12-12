import { afterEach, describe, expect, it } from 'bun:test';
import {
  type HerdrRequest,
  noAnswer,
  type ScriptedHerdr,
  startScriptedHerdr,
} from '@/messaging/tests/fakes/ScriptedHerdr';
import {
  connectAgent,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';

let daemon: RunningDaemon | undefined;
let herdr: ScriptedHerdr | undefined;
// A daemon that does not stop within 2 s is killed, so a failing stop test leaves nothing running.
afterEach(async () => {
  const running = daemon;
  daemon = undefined;
  if (running && (await Promise.race([running.stop(), Bun.sleep(2_000)])) === undefined) {
    running.kill();
  }
  if (running) {
    await removeDataDirectory(running.dataDirectory);
  }
  herdr?.stop();
});

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

// A daemon with Herdr waking and a builder in pane w1:p2 of the given Herdr; the coordinator sends.
const startWithBuilderIn = async (answer: (request: HerdrRequest) => unknown) => {
  herdr = startScriptedHerdr(answer);
  const running = await startDaemon(undefined, {
    args: ['--wake', 'herdr'],
    environment: { HERDR_SOCKET_PATH: herdr.path },
  });
  daemon = running;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(running))).stdout.trim();
  const coordinator = await connectAgent(running, await register('coordinator'), 'modern');
  await connectAgent(running, await register('builder'), 'modern', {
    'Ripple-Herdr-Pane': 'w1:p2',
  });
  const sendToBuilder = () =>
    coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body: 'Build the parser.' },
    });
  return { running, herdr, sendToBuilder };
};

const paneReporting = (status: string) => ({
  result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: status } },
});

const exitWithinOneSecond = (running: RunningDaemon) =>
  Promise.race([running.stop(), Bun.sleep(1_000).then(() => 'still running')]);

describe('Waking an idle agent through Herdr', () => {
  it('types a pointer into the pane of an idle agent when news arrives for it', async () => {
    const { herdr, sendToBuilder } = await startWithBuilderIn(({ method }) =>
      method === 'pane.get' ? paneReporting('idle') : { result: { type: 'agent_prompted' } },
    );

    await sendToBuilder();
    await settle(() => herdr.requests.some(({ method }) => method === 'agent.prompt'));

    expect(herdr.requests.find(({ method }) => method === 'agent.prompt')?.params).toEqual({
      target: 'w1:p2',
      text: '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    });
  });
  it('stops at once while it watches the pane of a working agent', async () => {
    const { running, herdr, sendToBuilder } = await startWithBuilderIn(({ method }) =>
      method === 'pane.get'
        ? paneReporting('working')
        : { result: { type: 'subscription_started' } },
    );
    await sendToBuilder();
    // The watch, after the first status check and the re-check once it is subscribed.
    const watching = () =>
      herdr.requests.filter(({ method }) => method === 'pane.get').length === 2 &&
      herdr.requests.filter(({ method }) => method === 'events.subscribe').length === 1 &&
      herdr.openConnections() === 1;
    await settle(watching);
    expect(watching()).toBe(true);

    const exited = await exitWithinOneSecond(running);

    expect(exited).toBe(0);
  });
  it('stops at once while a Herdr call waits for an answer, and logs no failure of it', async () => {
    const { running, herdr, sendToBuilder } = await startWithBuilderIn(() => noAnswer);
    await sendToBuilder();
    await settle(() => herdr.requests.some(({ method }) => method === 'pane.get'));
    expect(herdr.openConnections()).toBe(1);

    const exited = await exitWithinOneSecond(running);

    expect(exited).toBe(0);
    expect(running.log()).not.toContain('herdr wake for builder failed');
  });
});
