// What the wake runs (scripts/opencode-run.ts, scripts/omp-run.ts) share and that touches the
// machine: a process's command line, a poll that stops with the run, the operator's view of every
// message, and the count of files that hold a secret. Their pure rules live in the verdict modules.

import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Maybe } from '@/shared/domain/Maybe';
import type { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import type { LiveProcesses } from './live-processes';
import { secretFileCount } from './opencode-verdict';
import { run } from './processes';
import type { MessageSummary } from './real-run-conversation';

const pollMilliseconds = 2_000;

// A process's command line with its environment, as `ps -E` prints it.
export const commandOf = async (pid: number) =>
  (await run(['ps', '-E', '-ww', '-p', String(pid), '-o', 'command='])).stdout;

// Polls a condition until it holds, the run starts stopping, or the time is up.
export const until = async (
  what: string,
  condition: () => Promise<boolean>,
  limits: { timeoutMs: number; live?: LiveProcesses },
) => {
  const deadline = performance.now() + limits.timeoutMs;
  while (performance.now() < deadline && !limits.live?.isStopping()) {
    if (await condition()) {
      return;
    }
    await Bun.sleep(pollMilliseconds);
  }
  throw new Error(`the run waited ${limits.timeoutMs / 1000} s for ${what}, or began stopping`);
};

// A message the run read back, with when its recipient read it, if it has.
export type RunMessage = MessageSummary & { read_at?: string };

// Every message with its state and when its recipient read it, read as the operator: a tool call
// as an agent would mark it seen, and change what the run measures.
export const operatorSummaries = async (operator: DaemonClient): Promise<RunMessage[]> => {
  const entries = await operator.messagesAfter(Maybe.none(), AbortSignal.timeout(10_000));
  return Promise.all(
    entries.map(async (entry) => {
      const shown = await operator.showMessage(entry.id);
      return {
        id: entry.id,
        kind: entry.kind,
        from: entry.from,
        to: entry.to,
        sent_at: entry.sentAt,
        state: shown.state,
        ...shown.readAt.fold(
          () => ({}),
          (readAt) => ({ read_at: readAt }),
        ),
      };
    }),
  );
};

// How many files of a folder hold a secret, of those changed since a time when one is given: read
// and searched in this process, so no secret is ever on a command line.
export const secretFilesIn = async (
  folder: string,
  secrets: string[],
  changedSince = 0,
): Promise<number> => {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const recent = await Promise.all(
    paths.map(async (path) =>
      (await stat(path).then(
        (info) => info.mtimeMs,
        () => 0,
      )) >= changedSince
        ? path
        : undefined,
    ),
  );
  const files = await Promise.all(
    recent.filter((path) => path !== undefined).map((path) => Bun.file(path).bytes()),
  );
  return secretFileCount(files, secrets);
};
