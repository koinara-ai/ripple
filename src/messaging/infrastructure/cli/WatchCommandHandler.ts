import { setTimeout } from 'node:timers/promises';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure, type CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type { DaemonAnswer } from '@/shared/infrastructure/cli/DaemonAnswer';
import type { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { formatMessageEntry } from './formatMessageEntry';
import { readEveryPage } from './readEveryPage';

type WatchOutput = { stdout: (text: string) => void; stderr: (text: string) => void };

// `ripple watch`: the operator follows every message the daemon holds as it is sent, by polling
// the operator API (ADR 0029). It changes nothing, and stops when the signal aborts.
export class WatchCommandHandler {
  constructor(
    private readonly daemonClient: DaemonClient,
    private readonly pollIntervalMilliseconds: number,
  ) {}

  // A request that the stop interrupts rejects: that is the stop, not a failure, unless the stop
  // itself came with one.
  async watch(output: WatchOutput, signal: AbortSignal): Promise<CommandOutput> {
    try {
      await this.follow(output, signal);
    } catch (error) {
      if (!signal.aborted) {
        throw error;
      }
    }
    if (signal.reason instanceof CommandFailure) {
      throw signal.reason;
    }
    return { stdout: '', stderr: '' };
  }

  private async follow(output: WatchOutput, signal: AbortSignal): Promise<never> {
    const latest = await readEveryPage(this.daemonClient, '/operator/messages', {
      parameters: [['last', '10']],
      signal,
    });
    this.print(latest, output);
    output.stderr(
      `Watching the messages of the Ripple daemon at ${this.daemonClient.baseUrl()}. Stop with Ctrl-C.\n`,
    );
    let cursor = this.lastIdOf(latest, Maybe.none());
    // The wait rejects when the signal aborts, which ends the loop.
    for (;;) {
      await setTimeout(this.pollIntervalMilliseconds, undefined, { signal });
      const sent = await readEveryPage(this.daemonClient, '/operator/messages', {
        after: cursor,
        signal,
      });
      this.print(sent, output);
      cursor = this.lastIdOf(sent, cursor);
    }
  }

  // One write per batch, so that a batch reaches a pipe whole.
  private print(messages: DaemonAnswer[], output: WatchOutput): void {
    if (messages.length > 0) {
      output.stdout(messages.map(formatMessageEntry).join(''));
    }
  }

  private lastIdOf(messages: DaemonAnswer[], cursor: Maybe<string>): Maybe<string> {
    const last = messages.at(-1);
    return last === undefined ? cursor : Maybe.some(last.readText('id'));
  }
}
