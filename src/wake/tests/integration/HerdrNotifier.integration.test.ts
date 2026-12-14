import { afterEach, describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { logLineLimit, writeLogLine } from '@/shared/infrastructure/daemon/daemonLog';
import type { HerdrStatus } from '@/wake/infrastructure/adapters/herdr/HerdrClient';
import { HerdrHints } from '@/wake/infrastructure/adapters/herdr/HerdrHints';
import { HerdrNotifier } from '@/wake/infrastructure/adapters/herdr/HerdrNotifier';
import { SocketHerdrClient } from '@/wake/infrastructure/adapters/herdr/SocketHerdrClient';
import {
  type HerdrRequest,
  hangUp,
  noAnswer,
  rawLine,
  type ScriptedHerdr,
  startScriptedHerdr,
} from '@/wake/tests/fakes/ScriptedHerdr';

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

const notifierFor = (
  socket: string,
  timeoutMs = 5_000,
  log: (line: string) => void = () => undefined,
) => {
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

  it('watches the same pane id on two sockets apart, and wakes each agent through its own socket', async () => {
    const deadline = deadlineIn(4_000);
    const statuses: Record<string, HerdrStatus> = { one: 'working', two: 'working' };
    const one = herdrReporting(() => statuses.one ?? 'working');
    const two = herdrReporting(() => statuses.two ?? 'working');
    const hints = new HerdrHints();
    const reviewer = AgentName.create('reviewer');
    hints.record(
      'builder',
      new Headers({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Herdr-Socket': one.path }),
    );
    hints.record(
      'reviewer',
      new Headers({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Herdr-Socket': two.path }),
    );
    const notifier = new HerdrNotifier(
      hints,
      new SocketHerdrClient('/nowhere/herdr.sock', 1_000),
      async () => ({ unread: 1, other: 0 }),
      () => undefined,
    );
    const prompts = (herdr: ScriptedHerdr) =>
      herdr.requests.filter(({ method }) => method === 'agent.prompt');
    const idle = {
      event: 'pane.agent_status_changed',
      data: { pane_id: 'w1:p2', agent_status: 'idle' },
    };

    await notifier.deliver(builder);
    await notifier.deliver(reviewer);
    await settle(deadline, () => subscriptions(one) === 1 && subscriptions(two) === 1);
    statuses.one = 'idle';
    one.push(idle);
    await settle(deadline, () => prompts(one).length === 1);
    statuses.two = 'idle';
    two.push(idle);
    await settle(deadline, () => prompts(two).length === 1);

    expect([subscriptions(one), subscriptions(two)]).toEqual([1, 1]);
    expect(prompts(one).map(({ params }) => params.text)).toEqual([
      expect.stringContaining('builder'),
    ]);
    expect(prompts(two).map(({ params }) => params.text)).toEqual([
      expect.stringContaining('reviewer'),
    ]);
  });

  it("logs a Herdr's error message through the daemon's writer: escaped, on one line, cut", async () => {
    const message = [
      'bad',
      String.fromCharCode(27),
      '[2J',
      String.fromCharCode(13),
      'x'.repeat(60_000),
    ].join('');
    const herdr = startScriptedHerdr(() => ({ error: { code: 'boom', message } }));
    started.push(herdr);
    const lines: string[] = [];

    await notifierFor(
      herdr.path,
      1_000,
      writeLogLine((line) => lines.push(line)),
    ).deliver(builder);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith(
      'herdr wake for builder failed: herdr pane.get: boom: bad\\u001b[2J\\u000dxxx',
    );
    expect(lines[0]).toHaveLength(logLineLimit + ' [cut]'.length);
  });
});
