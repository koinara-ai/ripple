import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Maybe } from '@/shared/domain/Maybe';
import type { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { LiveProcesses } from '../live-processes';
import { operatorSummaries, secretFilesIn, until } from '../run-helpers';

// Built at run time, so no hook sees a whole credential.
const secret = ['run', 'helpers', crypto.randomUUID()].join('-');

describe("The wake runs' shared helpers", () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-run-helpers-'));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('stops waiting at once when the run begins stopping', async () => {
    const live = new LiveProcesses();
    await live.stopAll();
    const started = performance.now();

    const waiting = until('something that never holds', async () => false, {
      timeoutMs: 60_000,
      live,
    });

    await expect(waiting).rejects.toThrow('or began stopping');
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('counts only the files changed since a time when one is given', async () => {
    await writeFile(join(folder, 'old.log'), `token ${secret}`);
    await writeFile(join(folder, 'new.log'), `token ${secret}`);
    await writeFile(join(folder, 'clean.log'), 'nothing here');
    const longAgo = new Date('2020-01-01T00:00:00Z');
    await utimes(join(folder, 'old.log'), longAgo, longAgo);
    const since = Date.parse('2024-01-01T00:00:00Z');

    const counts = [
      await secretFilesIn(folder, [secret]),
      await secretFilesIn(folder, [secret], since),
    ];

    expect(counts).toEqual([2, 1]);
  });

  it('reads when each recipient read its message, and nothing for one unread', async () => {
    const entry = (id: string) => ({
      id,
      kind: 'note',
      from: 'a',
      to: 'b',
      conversation: id,
      sentAt: '2026-12-13T00:00:00.000Z',
      body: 'x',
    });
    const operator = {
      messagesAfter: async () => [entry('read'), entry('unread')],
      showMessage: async (id: string) => ({
        state: id === 'read' ? 'read' : 'unread',
        readAt: id === 'read' ? Maybe.some('2026-12-13T00:00:05.000Z') : Maybe.none(),
      }),
    } as unknown as DaemonClient;

    const summaries = await operatorSummaries(operator);

    expect(summaries.map((message) => message.read_at)).toEqual([
      '2026-12-13T00:00:05.000Z',
      undefined,
    ]);
    expect('read_at' in (summaries[1] ?? {})).toBe(false);
  });
});
