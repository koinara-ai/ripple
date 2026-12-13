import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { AuditEventDto } from '@/messaging/application/AuditEventDto';
import type { AuditHook } from '@/messaging/application/ports/AuditEvents';
import type { AuditHookRun, CommandHooks } from '@/messaging/application/ports/CommandHooks';
import type { AuditPoint } from '@/messaging/domain/value-objects/Hook';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { QueuedAuditEvents } from '@/messaging/infrastructure/adapters/QueuedAuditEvents';

const hook = HookName.parse('scan').getOrThrow();

const auditHook = (name: string): AuditHook => ({
  name: HookName.parse(name).getOrThrow(),
  run: ['/bin/log', name],
  timeoutMs: 5_000,
});
const alpha = auditHook('alpha');
const beta = auditHook('beta');

const idOf = (number: number) => `msg_${String(number).padStart(20, '0')}`;

const eventOf = (number = 1, extra: Partial<AuditEventDto> = {}): AuditEventDto => ({
  id: idOf(number),
  kind: 'note',
  from: 'lead',
  to: 'builder',
  conversation: idOf(number),
  sent_at: '2026-12-13T10:00:00.000Z',
  state: 'unread',
  ...extra,
});

const heldEvent = (reason = 'Check it.') => eventOf(1, { state: 'held', hook: 'review', reason });

const refusedEvent = (reason = 'It holds a token.'): AuditEventDto => ({
  id: idOf(1),
  kind: 'note',
  from: 'lead',
  to: 'builder',
  conversation: idOf(1),
  hook: 'secrets',
  reason,
});

const exited = (status: number) =>
  HookReport.ended({ ending: { status }, stdout: new Uint8Array(), stderr: '' });
const succeeded = exited(0);

// Command hooks whose every run waits for the test to end it, so a case orders runs and reports
// itself; each run is recorded with what it was given.
const pendingHooks = () => {
  const runs: {
    command: AuditHookRun;
    report: (report: HookReport) => void;
    reject: (error: Error) => void;
  }[] = [];
  const commandHooks: CommandHooks = {
    run: (command) =>
      new Promise<HookReport>((resolve, reject) => {
        runs.push({ command: command as AuditHookRun, report: resolve, reject });
      }),
  };
  const runOf = (name: string) => runs.filter(({ command }) => command.hook.name.value === name);
  return { commandHooks, runs, runOf };
};

// Every callback the queues scheduled has run: no timer, only the turns of the event loop.
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

const createAudit = () => {
  const hooks = pendingHooks();
  const log = mock((_: string) => {});
  const audit = new QueuedAuditEvents(hooks.commandHooks, log);
  const publish = (point: AuditPoint, event: AuditEventDto, matching: AuditHook[] = []) =>
    audit.publish({ point, event, hooks: matching });
  const lines = () => log.mock.calls.map(([line]) => line);
  return { ...hooks, audit, log, publish, lines };
};

let rejections: unknown[] = [];
const onRejection = (reason: unknown) => {
  rejections.push(reason);
};
beforeEach(() => {
  rejections = [];
  process.on('unhandledRejection', onRejection);
});
afterEach(() => {
  process.off('unhandledRejection', onRejection);
});

describe('The failure verdicts', () => {
  const quietHooks: CommandHooks = { run: async () => succeeded };

  it.each(['closed', 'open'] as const)(
    'logs one line for a failure verdict under %s',
    (onFailure) => {
      const log = mock();

      new QueuedAuditEvents(quietHooks, log).failed({ hook, cause: 'could not start', onFailure });

      expect(log.mock.calls).toEqual([
        [`hook scan failed (on_failure = ${onFailure}): could not start`],
      ]);
    },
  );

  it('logs a cause a hook may have chosen on one line, with no control or format character', () => {
    const log = mock();
    const canary = ['audit', 'canary'].join('-');

    new QueuedAuditEvents(quietHooks, log).failed({
      hook,
      cause: `answered the unknown field x\ny\rz\u001b[2K\u202e${canary}`,
      onFailure: 'closed',
    });

    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0])).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    expect(String(log.mock.calls[0]?.[0])).toStartWith('hook scan failed (on_failure = closed): ');
  });

  it('never throws into the use case when its log fails', () => {
    const log = mock(() => {
      throw new Error('The log is closed.');
    });

    const failed = () =>
      new QueuedAuditEvents(quietHooks, log).failed({
        hook,
        cause: 'could not start',
        onFailure: 'closed',
      });

    expect(failed).not.toThrow();
  });
});

describe('The log of holds and refusals', () => {
  it('logs one line for a hold, with its id, sender, recipient, hook and reason, with no hook', () => {
    const { publish, lines, runs } = createAudit();

    publish('held', heldEvent());

    expect(lines()).toEqual([`hook review held ${idOf(1)} from lead to builder: Check it.`]);
    expect(runs).toEqual([]);
  });

  it('logs one line for a refusal by a hook, with the same, with no hook', () => {
    const { publish, lines } = createAudit();

    publish('refused', refusedEvent());

    expect(lines()).toEqual([
      `hook secrets refused ${idOf(1)} from lead to builder: It holds a token.`,
    ]);
  });

  it('logs a hold and runs its hooks too', () => {
    const { publish, lines, runs } = createAudit();

    publish('held', heldEvent(), [alpha]);

    expect(lines()).toHaveLength(1);
    expect(runs).toHaveLength(1);
  });

  it.each(['sent', 'read', 'acknowledged', 'released', 'rejected'] as const)(
    'logs nothing and runs nothing for a %s event with no hook',
    (point) => {
      const { publish, lines, runs } = createAudit();

      publish(point, eventOf());

      expect([lines(), runs]).toEqual([[], []]);
    },
  );

  it('logs a reason and a cause a hook chose on one line each, with no control or format character', async () => {
    const { publish, lines, runOf } = createAudit();
    const hostile = 'x\ny\rz\u001b[2K\u202ecanary';

    publish('held', heldEvent(hostile), [alpha]);
    runOf('alpha')[0]?.report(
      HookReport.ended({ ending: { signal: hostile }, stdout: new Uint8Array(), stderr: '' }),
    );
    await settled();

    expect(lines()).toHaveLength(2);
    expect(lines().some((line) => /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(line))).toBe(false);
  });

  const brokenLog = () => {
    throw new Error('The log is closed.');
  };

  it('never throws into the use case when its log fails', () => {
    const audit = new QueuedAuditEvents(pendingHooks().commandHooks, brokenLog);

    const publish = () => audit.publish({ point: 'held', event: heldEvent(), hooks: [alpha] });

    expect(publish).not.toThrow();
  });

  it('goes on with its queue after a failure it could not log', async () => {
    const { commandHooks, runOf } = pendingHooks();
    const audit = new QueuedAuditEvents(commandHooks, brokenLog);
    audit.publish({ point: 'sent', event: eventOf(1), hooks: [alpha] });
    runOf('alpha')[0]?.report(exited(1));
    await settled();

    audit.publish({ point: 'sent', event: eventOf(2), hooks: [alpha] });

    expect(runOf('alpha')).toHaveLength(2);
    expect(rejections).toEqual([]);
  });
});

describe('The queue of an audit hook', () => {
  it('runs each matching hook once, with the event and its point, before any run resolves', () => {
    const { publish, runs } = createAudit();
    const event = eventOf();

    publish('sent', event, [alpha, beta]);

    expect(runs.map(({ command }) => command)).toEqual([
      { hook: { ...alpha, point: 'sent' }, event },
      { hook: { ...beta, point: 'sent' }, event },
    ]);
  });

  it('starts no second run of a hook while its first has not reported', async () => {
    const { publish, runOf } = createAudit();

    publish('sent', eventOf(1), [alpha]);
    publish('sent', eventOf(2), [alpha]);
    await settled();

    expect(runOf('alpha')).toHaveLength(1);
  });

  it('runs the events of a hook in publication order, each once the last has reported', async () => {
    const { publish, runOf } = createAudit();
    for (const number of [1, 2, 3]) {
      publish('sent', eventOf(number), [alpha]);
    }

    for (const run of [0, 1]) {
      runOf('alpha')[run]?.report(succeeded);
      await settled();
    }

    expect(runOf('alpha').map(({ command }) => command.event.id)).toEqual([
      idOf(1),
      idOf(2),
      idOf(3),
    ]);
  });

  it("lets a hook run all its events while another hook's run never ends", async () => {
    const { publish, runOf } = createAudit();
    publish('sent', eventOf(0), [alpha]);
    for (const number of [1, 2, 3, 4, 5]) {
      publish('sent', eventOf(number), [beta]);
    }

    for (const run of [0, 1, 2, 3]) {
      runOf('beta')[run]?.report(succeeded);
      await settled();
    }

    expect(runOf('beta')).toHaveLength(5);
    expect(runOf('alpha')).toHaveLength(1);
  });

  it('keeps 1,000 events waiting behind the running one, with no drop line', () => {
    const { publish, lines } = createAudit();

    for (let number = 0; number <= 1_000; number += 1) {
      publish('sent', eventOf(number), [alpha]);
    }

    expect(lines()).toEqual([]);
  });

  it('drops the 1,001st waiting event with one line, and runs the 1,000 in order', async () => {
    const { publish, lines, runOf } = createAudit();
    for (let number = 0; number <= 1_001; number += 1) {
      publish('sent', eventOf(number), [alpha]);
    }

    expect(lines()).toEqual([
      `hook alpha dropped the sent event of ${idOf(1_001)}: 1000 events wait for it already`,
    ]);
    for (let run = 0; run <= 1_000; run += 1) {
      runOf('alpha')[run]?.report(succeeded);
      await settled();
    }
    expect(runOf('alpha').map(({ command }) => command.event.id)).toEqual(
      Array.from({ length: 1_001 }, (_, number) => idOf(number)),
    );
  });

  it.each([
    ['exit 1', exited(1), 'exited with status 1'],
    ['exit 2', exited(2), 'exited with status 2'],
    [
      'a signal',
      HookReport.ended({ ending: { signal: 'SIGKILL' }, stdout: new Uint8Array(), stderr: '' }),
      'was stopped by SIGKILL',
    ],
    ['the timeout', HookReport.timedOut(5_000), 'timed out after 5000 ms'],
    ['a passed cap', HookReport.passedCap(), 'printed more than 128 KiB'],
    ['a hook that could not start', HookReport.notStarted(), 'could not start'],
  ])('logs one failure line for %s, and runs the next event', async (_, report, cause) => {
    const { publish, lines, runOf } = createAudit();
    publish('read', eventOf(1), [alpha]);
    publish('read', eventOf(2), [alpha]);

    runOf('alpha')[0]?.report(report);
    await settled();

    expect(lines()).toEqual([`hook alpha failed on the read event of ${idOf(1)}: ${cause}`]);
    expect(runOf('alpha')).toHaveLength(2);
  });

  it.each([
    ['empty stdout', ''],
    ['garbage', 'not json'],
    ['a refusal', '{"decision":"refuse"}'],
  ])('logs nothing for a hook that exits 0 with %s', async (_, stdout) => {
    const { publish, lines, runOf } = createAudit();
    publish('read', eventOf(), [alpha]);

    runOf('alpha')[0]?.report(
      HookReport.ended({
        ending: { status: 0 },
        stdout: new TextEncoder().encode(stdout),
        stderr: '',
      }),
    );
    await settled();

    expect(lines()).toEqual([]);
  });

  it('logs a run that rejects as a failure, and goes on with no unhandled rejection', async () => {
    const { publish, lines, runOf } = createAudit();
    publish('read', eventOf(1), [alpha]);
    publish('read', eventOf(2), [alpha]);

    runOf('alpha')[0]?.reject(new Error('A defect.'));
    await settled();

    expect(lines()).toEqual([`hook alpha failed on the read event of ${idOf(1)}: could not start`]);
    expect(runOf('alpha')).toHaveLength(2);
    expect(rejections).toEqual([]);
  });

  it('goes on after a run that throws as it starts', async () => {
    const log = mock((_: string) => {});
    let calls = 0;
    const audit = new QueuedAuditEvents(
      {
        run: (_: AuditHookRun) => {
          calls += 1;
          if (calls === 1) {
            throw new Error('A defect.');
          }
          return Promise.resolve(succeeded);
        },
      },
      log,
    );

    audit.publish({ point: 'read', event: eventOf(1), hooks: [alpha] });
    audit.publish({ point: 'read', event: eventOf(2), hooks: [alpha] });
    await settled();

    expect(log.mock.calls).toEqual([
      [`hook alpha failed on the read event of ${idOf(1)}: could not start`],
    ]);
    expect(calls).toBe(2);
    expect(rejections).toEqual([]);
  });
});

describe("The daemon's stop", () => {
  it('starts no run after it, and drops the waiting events with one line per queue', async () => {
    const { publish, audit, lines, runOf } = createAudit();
    for (const number of [1, 2, 3, 4]) {
      publish('sent', eventOf(number), [alpha]);
    }
    publish('sent', eventOf(5), [beta]);
    runOf('beta')[0]?.report(succeeded);
    await settled();

    audit.stop();
    runOf('alpha')[0]?.report(succeeded);
    await settled();

    expect(runOf('alpha')).toHaveLength(1);
    expect(lines()).toEqual(['hook alpha dropped 3 waiting events: the daemon is stopping']);
  });

  it('still logs a hold published after it, and drops it for its hook with one line, running none', () => {
    const { publish, audit, lines, runs } = createAudit();
    audit.stop();

    publish('held', heldEvent(), [alpha]);

    expect(lines()).toEqual([
      `hook review held ${idOf(1)} from lead to builder: Check it.`,
      `hook alpha dropped the held event of ${idOf(1)}: the daemon is stopping`,
    ]);
    expect(runs).toEqual([]);
  });

  it('drops an event published after it with one line for each hook it matched', () => {
    const { publish, audit, lines, runs } = createAudit();
    audit.stop();

    publish('sent', eventOf(7), [alpha, beta]);

    expect(lines()).toEqual([
      `hook alpha dropped the sent event of ${idOf(7)}: the daemon is stopping`,
      `hook beta dropped the sent event of ${idOf(7)}: the daemon is stopping`,
    ]);
    expect(runs).toEqual([]);
  });
});
