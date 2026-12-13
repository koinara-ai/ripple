import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type { DaemonClient, HoldDecision } from '@/shared/infrastructure/cli/DaemonClient';
import { formatTable } from '@/shared/infrastructure/cli/formatTable';

// `ripple hold ...`: the operator reviews held messages, as a client of the operator API
// (ADR 0025), noun then verb as `ripple agent` (ADR 0013).
export class HoldCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async list(): Promise<CommandOutput> {
    const held = await this.daemonClient.listHolds();
    if (held.length === 0) {
      return { stdout: '', stderr: 'No messages are held.\n' };
    }
    const rows = held.map(({ id, sentAt, from, to, kind, hook, reason }) => [
      id,
      sentAt,
      from,
      to,
      kind,
      hook,
      reason,
    ]);
    return {
      stdout: formatTable(['ID', 'SENT AT', 'FROM', 'TO', 'KIND', 'HOOK', 'REASON'], rows),
      stderr: '',
    };
  }

  async release(id: string): Promise<CommandOutput> {
    return {
      stdout: `${this.describeRelease(id, await this.daemonClient.releaseHold(id))}\n`,
      stderr: '',
    };
  }

  async reject(id: string): Promise<CommandOutput> {
    await this.daemonClient.rejectHold(id);
    return { stdout: `Rejected ${id}.\n`, stderr: '' };
  }

  // A release that met a later deliver hook names it, with its reason (ADR 0025).
  private describeRelease(id: string, { state, hook, reason }: HoldDecision): string {
    if (state === 'unread') {
      return `Released ${id}.`;
    }
    const stoppedBy = `${hook.getOrThrow()}: ${reason.getOrThrow()}`;
    return state === 'held'
      ? `${id} is held again by ${stoppedBy}`
      : `${id} was rejected by ${stoppedBy}`;
  }
}
