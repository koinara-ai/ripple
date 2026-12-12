import { afterEach, describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HerdrStatus } from '@/messaging/infrastructure/adapters/herdr/HerdrClient';
import { HerdrHints } from '@/messaging/infrastructure/adapters/herdr/HerdrHints';
import { HerdrNotifier } from '@/messaging/infrastructure/adapters/herdr/HerdrNotifier';
import { SocketHerdrClient } from '@/messaging/infrastructure/adapters/herdr/SocketHerdrClient';
import {
  type HerdrRequest,
  hangUp,
  noAnswer,
  rawLine,
  type ScriptedHerdr,
  startScriptedHerdr,
} from '@/messaging/tests/fakes/ScriptedHerdr';

const builder = AgentName.create('builder');
const started: ScriptedHerdr[] = [];
afterEach(() => {
  for (const herdr of started.splice(0)) {
    herdr.stop();
  }
});

// One deadline per test, under Bun's 5 s, so a failure shows the assertion and not a timeout.
const deadlineIn = (ms: number) => Date.now() + ms;
const settle = async (
  deadline: number,
  condition: () => boolean,
  onEachTry: () => unknown = () => undefined,
) => {
  while (!condition() && Date.now() < deadline) {
    await onEachTry();
    await Bun.sleep(5);
  }
};

const herdrReporting = (status: () => HerdrStatus, path?: string) => {
  const herdr = startScriptedHerdr(({ method }: HerdrRequest) => {
    if (method === 'pane.get') {
      return { result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: status() } } };
    }
    return { result: { type: method === 'events.subscribe' ? 'subscription_started' : 'ok' } };
  }, path);
  started.push(herdr);
  return herdr;
};

const notifierFor = (socket: string, timeoutMs = 5_000, log = (_line: string) => undefined) => {
  const hints = new HerdrHints();
  hints.record(
    'builder',
    new Headers({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Herdr-Socket': socket }),
  );
  return new HerdrNotifier(
    hints,
    new SocketHerdrClient('/nowhere/herdr.sock', timeoutMs),
    async () => ({ unread: 1, other: 0 }),
    log,
  );
};

const subscriptions = (herdr: ScriptedHerdr) =>
  herdr.requests.filter(({ method }) => method === 'events.subscribe').length;

describe('The Herdr notifier over the socket client', () => {
  it('watches a working pane again once Herdr has restarted, and wakes it at the end of the turn', async () => {
    const deadline = deadlineIn(4_000);
    let status: HerdrStatus = 'working';
    const first = herdrReporting(() => status);
    const notifier = notifierFor(first.path, 500);
    await notifier.deliver(builder);
    await settle(deadline, () => subscriptions(first) === 1);
    first.stop();
    const restarted = herdrReporting(() => status, first.path);

    await settle(
      deadline,
      () => subscriptions(restarted) > 0,
      () => notifier.deliver(builder),
    );
    status = 'idle';
    restarted.push({
      event: 'pane.agent_status_changed',
      data: { pane_id: 'w1:p2', agent_status: 'idle' },
    });
    await settle(deadline, () =>
      restarted.requests.some(({ method }) => method === 'agent.prompt'),
    );

    expect(subscriptions(restarted)).toBe(1);
    expect(restarted.requests.filter(({ method }) => method === 'agent.prompt')).toHaveLength(1);
  });
  for (const { name, answer, timeoutMs, cause } of [
    { name: 'never answers', answer: noAnswer, timeoutMs: 50, cause: 'no answer within 50 ms' },
    { name: 'hangs up', answer: hangUp, timeoutMs: 1_000, cause: 'closed without an answer' },
    {
      name: 'answers a line that is not JSON',
      answer: rawLine('not json'),
      timeoutMs: 1_000,
      cause: 'answer is not JSON',
    },
  ]) {
    it(`logs a Herdr that ${name} once, and leaves no connection open`, async () => {
      const herdr = startScriptedHerdr(() => answer);
      started.push(herdr);
      const lines: string[] = [];
      const notifier = notifierFor(herdr.path, timeoutMs, (line) => {
        lines.push(line);
      });

      await notifier.deliver(builder);
      await notifier.deliver(builder);
      await settle(deadlineIn(1_000), () => herdr.openConnections() === 0);

      expect(lines).toEqual([`herdr wake for builder failed: herdr pane.get: ${cause}`]);
      expect(herdr.requests).toHaveLength(2);
      expect(herdr.openConnections()).toBe(0);
    });
  }
});
