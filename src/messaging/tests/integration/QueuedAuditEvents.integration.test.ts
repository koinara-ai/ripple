import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AuditEventDto } from '@/messaging/application/AuditEventDto';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { BunCommandHooks } from '@/messaging/infrastructure/adapters/BunCommandHooks';
import { QueuedAuditEvents } from '@/messaging/infrastructure/adapters/QueuedAuditEvents';
import { readOnceSettled, settleDeadlineMs } from '@/shared/tests/e2e/daemonProcess';

let folder = '';

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'ripple-audit-')));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const eventOf = (id: string): AuditEventDto => ({
  id,
  kind: 'note',
  from: 'lead',
  to: 'builder',
  conversation: id,
  sent_at: '2026-12-13T10:00:00.000Z',
  state: 'unread',
});

const script = (name: string, text: string) => {
  const path = join(folder, name);
  writeFileSync(path, `#!/bin/sh\n${text}\n`);
  chmodSync(path, 0o755);
  return path;
};

const textOf = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

// The real runner and the queues, logging into one list.
const createAudit = (graceMs = 200) => {
  const lines: string[] = [];
  const commandHooks = new BunCommandHooks({
    version: '9.9.9',
    workingDirectory: folder,
    graceMs,
    log: (line) => lines.push(line),
  });
  const audit = new QueuedAuditEvents(commandHooks, (line) => lines.push(line));
  return { lines, commandHooks, audit };
};

const linesOnceSettled = (lines: string[], count: number) =>
  readOnceSettled(
    async () => [...lines],
    (read) => read.length >= count,
    settleDeadlineMs,
  );

describe('The audit queues on real hook processes', () => {
  it('logs one failure for a hook that exits 3, then runs its next event', async () => {
    const ran = join(folder, 'ran');
    const hook = script('hook.sh', `echo "$RIPPLE_ON" >> '${ran}'\nexit 3`);
    const { lines, commandHooks, audit } = createAudit();
    const hooks = [{ name: HookName.parse('audit').getOrThrow(), run: [hook], timeoutMs: 2_000 }];

    try {
      audit.publish({ point: 'sent', event: eventOf('msg_aaaaaaaaaaaaaaaaaaaa'), hooks });
      audit.publish({ point: 'read', event: eventOf('msg_bbbbbbbbbbbbbbbbbbbb'), hooks });
      const logged = await linesOnceSettled(lines, 2);

      expect(logged).toEqual([
        'hook audit failed on the sent event of msg_aaaaaaaaaaaaaaaaaaaa: exited with status 3',
        'hook audit failed on the read event of msg_bbbbbbbbbbbbbbbbbbbb: exited with status 3',
      ]);
      expect(textOf(ran)).toBe('sent\nread\n');
    } finally {
      await commandHooks.endAll();
    }
  });

  it('starts the next run of a hook that outlived its timeout only once its process has ended', async () => {
    const pids = join(folder, 'pids');
    const overlap = join(folder, 'overlap');
    // Each run ignores SIGTERM, checks whether the previous run's process is still alive, and sleeps
    // in short steps, so only the SIGKILL after the grace ends it.
    const hook = script(
      'hook.sh',
      [
        "trap '' TERM",
        `if [ -s '${pids}' ] && kill -0 "$(tail -1 '${pids}')" 2>/dev/null; then echo alive >> '${overlap}'; fi`,
        `echo $$ >> '${pids}'`,
        'i=0; while [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done',
      ].join('\n'),
    );
    const { lines, commandHooks, audit } = createAudit();
    const hooks = [{ name: HookName.parse('slow').getOrThrow(), run: [hook], timeoutMs: 500 }];

    try {
      audit.publish({ point: 'sent', event: eventOf('msg_aaaaaaaaaaaaaaaaaaaa'), hooks });
      audit.publish({ point: 'sent', event: eventOf('msg_bbbbbbbbbbbbbbbbbbbb'), hooks });
      const logged = await readOnceSettled(
        async () => [...lines],
        (read) => read.filter((line) => line.includes('failed on the sent event')).length === 2,
        settleDeadlineMs,
      );

      expect(logged.filter((line) => line.includes('failed on the sent event'))).toEqual([
        'hook slow failed on the sent event of msg_aaaaaaaaaaaaaaaaaaaa: timed out after 500 ms',
        'hook slow failed on the sent event of msg_bbbbbbbbbbbbbbbbbbbb: timed out after 500 ms',
      ]);
      expect(textOf(pids).trim().split('\n')).toHaveLength(2);
      expect(textOf(overlap)).toBe('');
    } finally {
      await commandHooks.endAll();
    }
  });
});
