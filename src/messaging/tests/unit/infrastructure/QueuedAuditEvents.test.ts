import { describe, expect, it, mock } from 'bun:test';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { QueuedAuditEvents } from '@/messaging/infrastructure/adapters/QueuedAuditEvents';

const hook = HookName.parse('scan').getOrThrow();

describe('The audit events', () => {
  it.each(['closed', 'open'] as const)(
    'logs one line for a failure verdict under %s',
    (onFailure) => {
      const log = mock();

      new QueuedAuditEvents(log).failed({ hook, cause: 'could not start', onFailure });

      expect(log.mock.calls).toEqual([
        [`hook scan failed (on_failure = ${onFailure}): could not start`],
      ]);
    },
  );

  it('logs a cause a hook may have chosen on one line, with no control or format character', () => {
    const log = mock();
    const canary = ['audit', 'canary'].join('-');

    new QueuedAuditEvents(log).failed({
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
      new QueuedAuditEvents(log).failed({ hook, cause: 'could not start', onFailure: 'closed' });

    expect(failed).not.toThrow();
  });
});
