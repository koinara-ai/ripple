import type { Clock } from '@/shared/application/ports/Clock';
import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type { DaemonClient, WaitingMessage } from '@/shared/infrastructure/cli/DaemonClient';
import { formatTable } from '@/shared/infrastructure/cli/formatTable';
import { formatAge } from './formatAge';

// `ripple waiting`: everything that waits on someone, held messages and pending questions of
// every agent, oldest first, as a client of the operator API (ADRs 0006, 0025).
export class WaitingCommandHandler {
  constructor(
    private readonly daemonClient: DaemonClient,
    private readonly clock: Clock,
  ) {}

  async list(): Promise<CommandOutput> {
    const waiting = await this.daemonClient.listWaiting();
    if (waiting.length === 0) {
      return { stdout: '', stderr: 'Nothing is waiting.\n' };
    }
    const rows = waiting.map((message) => [
      formatAge(this.ageInSeconds(message)),
      message.waitsFor,
      message.id,
      message.from,
      message.to,
      message.kind,
      message.hook.fold(
        () => '',
        (hook) => hook,
      ),
      message.reason.fold(
        () => '',
        (reason) => reason,
      ),
    ]);
    return {
      stdout: formatTable(['AGE', 'WAITS FOR', 'ID', 'FROM', 'TO', 'KIND', 'HOOK', 'REASON'], rows),
      stderr: '',
    };
  }

  // For scripts: the CLI's own names, which hold across releases as the commands do (ADR 0019).
  async listAsJson(): Promise<CommandOutput> {
    const waiting = (await this.daemonClient.listWaiting()).map((message) => ({
      id: message.id,
      waits_for: message.waitsFor,
      kind: message.kind,
      from: message.from,
      to: message.to,
      conversation: message.conversation,
      sent_at: message.sentAt,
      age_seconds: this.ageInSeconds(message),
      ...message.hook.fold(
        // Stryker disable next-line ArrowFunction: spreading undefined adds no key, as {} does
        () => ({}),
        (hook) => ({ hook }),
      ),
      ...message.reason.fold(
        // Stryker disable next-line ArrowFunction: spreading undefined adds no key, as {} does
        () => ({}),
        (reason) => ({ reason }),
      ),
    }));
    return { stdout: `${JSON.stringify({ waiting })}\n`, stderr: '' };
  }

  private ageInSeconds(message: WaitingMessage): number {
    return Math.floor((this.clock.now().getTime() - Date.parse(message.sentAt)) / 1000);
  }
}
