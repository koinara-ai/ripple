import type { Clock } from '@/shared/application/ports/Clock';
import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type { DaemonClient, WaitingMessage } from '@/shared/infrastructure/cli/DaemonClient';
import { formatTable } from '@/shared/infrastructure/cli/formatTable';

// An age in its largest whole unit: 42s, 5m, 3h or 2d. A clock behind the daemon's reads 0s.
export const formatAge = (seconds: number): string => {
  const units: [string, number][] = [
    ['d', 86_400],
    ['h', 3_600],
    ['m', 60],
  ];
  const [unit, size] = units.find(([, length]) => seconds >= length) ?? ['s', 1];
  return `${Math.floor(Math.max(seconds, 0) / size)}${unit}`;
};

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
      message.waiting,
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
      stdout: formatTable(['AGE', 'WAITING', 'ID', 'FROM', 'TO', 'KIND', 'HOOK', 'REASON'], rows),
      stderr: '',
    };
  }

  // For scripts: the CLI's own names, which hold across releases as the commands do (ADR 0019).
  async listAsJson(): Promise<CommandOutput> {
    const waiting = (await this.daemonClient.listWaiting()).map((message) => ({
      id: message.id,
      waiting: message.waiting,
      kind: message.kind,
      from: message.from,
      to: message.to,
      conversation: message.conversation,
      sent_at: message.sentAt,
      age_seconds: this.ageInSeconds(message),
      ...message.hook.fold(
        () => ({}),
        (hook) => ({ hook }),
      ),
      ...message.reason.fold(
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
