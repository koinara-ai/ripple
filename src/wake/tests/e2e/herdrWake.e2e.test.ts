import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import {
  type HerdrRequest,
  noAnswer,
  type ScriptedHerdr,
  startScriptedHerdr,
} from '@/wake/tests/fakes/ScriptedHerdr';

setDefaultTimeout(e2eTimeoutMs);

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

// A daemon with Herdr waking, beside the given Herdr; agents join it, each in its pane if it has one.
const startHerdrDaemon = async (answer: (request: HerdrRequest) => unknown) => {
  const scripted = startScriptedHerdr(answer);
  herdr = scripted;
  const running = await startDaemon(undefined, {
    args: ['--wake', 'herdr'],
    environment: { HERDR_SOCKET_PATH: scripted.path },
  });
  daemon = running;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(running))).stdout.trim();
  const join = async (name: string, pane?: string) =>
    connectAgent(
      running,
      await register(name),
      'modern',
      pane === undefined ? {} : { 'Ripple-Herdr-Pane': pane },
    );
  const promptsTo = (pane: string) =>
    scripted.requests
      .filter(({ method, params }) => method === 'agent.prompt' && params.target === pane)
      .map(({ params }) => params.text);
  return { running, herdr: scripted, register, join, promptsTo };
};

// A daemon with Herdr waking and a builder in pane w1:p2 of the given Herdr; the coordinator sends.
const startWithBuilderIn = async (answer: (request: HerdrRequest) => unknown) => {
  const { running, register, herdr: scripted } = await startHerdrDaemon(answer);
  const coordinator = await connectAgent(running, await register('coordinator'), 'modern');
  await connectAgent(running, await register('builder'), 'modern', {
    'Ripple-Herdr-Pane': 'w1:p2',
  });
  const sendToBuilder = () =>
    coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body: 'Build the parser.' },
    });
  return { running, herdr: scripted, sendToBuilder };
};

const idlePanes = ({ method, params }: HerdrRequest) =>
  method === 'pane.get'
    ? { result: { type: 'pane_info', pane: { pane_id: params.pane_id, agent_status: 'idle' } } }
    : { result: { type: 'agent_prompted' } };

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
  it('wakes an idle asker whose question a removal abandons, with news and no count', async () => {
    const { running, join, register, promptsTo } = await startHerdrDaemon(idlePanes);
    const coordinator = await join('coordinator', 'w1:p1');
    await register('builder');
    const asked = await coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'question', body: 'Which parser?' },
    });
    expect(asked.isError).toBeFalsy();
    expect(promptsTo('w1:p1')).toEqual([]);

    await runRipple(['agent', 'remove', 'builder'], operatorEnvironment(running));
    await settle(() => promptsTo('w1:p1').length > 0);
    // A barrier: its pointer comes after any second pointer for the removal would have.
    await (await join('reviewer')).callTool({
      name: 'send',
      arguments: { to: 'coordinator', kind: 'note', body: 'Reviewed.' },
    });
    await settle(() => promptsTo('w1:p1').length > 1);

    expect(promptsTo('w1:p1')).toEqual([
      '<ripple>news for coordinator. Call the ripple wait tool.</ripple>',
      '<ripple>1 new message for coordinator. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('wakes an idle reader whose read question is withdrawn, with news and no count', async () => {
    const { join, promptsTo } = await startHerdrDaemon(idlePanes);
    const coordinator = await join('coordinator');
    const builder = await join('builder', 'w1:p2');
    const asked = await coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'question', body: 'Which parser?' },
    });
    const question = Object(asked.structuredContent) as { id: string };
    await settle(() => promptsTo('w1:p2').length > 0);
    await builder.callTool({ name: 'read', arguments: { ids: [question.id] } });
    expect(promptsTo('w1:p2')).toEqual([
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    ]);

    await coordinator.callTool({ name: 'withdraw', arguments: { question: question.id } });
    await settle(() => promptsTo('w1:p2').length > 1);
    // A barrier: its pointer comes after any second pointer for the withdrawal would have.
    await coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body: 'Use the old parser.' },
    });
    await settle(() => promptsTo('w1:p2').length > 2);

    expect(promptsTo('w1:p2')).toEqual([
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
      '<ripple>news for builder. Call the ripple wait tool.</ripple>',
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    ]);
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
