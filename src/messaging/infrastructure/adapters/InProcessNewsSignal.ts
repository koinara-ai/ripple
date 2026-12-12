import type { NewsSignal, SignalEnd } from '@/messaging/application/ports/NewsSignal';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Clock } from '@/shared/application/ports/Clock';

type Subscription = { agent: AgentName; end: (how: SignalEnd) => void };

// The news signal of one daemon process: its waits subscribe in memory, and nothing survives a
// restart, which loses nothing a wait needs (ADR 0008).
export class InProcessNewsSignal implements NewsSignal {
  private subscriptions: Subscription[] = [];
  private isStopped = false;

  constructor(private readonly clock: Clock) {}

  raise(agents: AgentName[]): void {
    const raised = this.subscriptions.filter((subscription) =>
      agents.some((agent) => agent.equals(subscription.agent)),
    );
    for (const subscription of raised) {
      subscription.end('raised');
    }
  }

  next(agent: AgentName, deadline: Date, abort: AbortSignal): Promise<SignalEnd> {
    if (abort.aborted) {
      return Promise.resolve('aborted');
    }
    if (this.isStopped) {
      return Promise.resolve('deadline');
    }
    const { promise, resolve } = Promise.withResolvers<SignalEnd>();
    const onAbort = () => subscription.end('aborted');
    const timer = setTimeout(
      () => subscription.end('deadline'),
      Math.max(0, deadline.getTime() - this.clock.now().getTime()),
    );
    const subscription: Subscription = {
      agent,
      end: (how) => {
        clearTimeout(timer);
        abort.removeEventListener('abort', onAbort);
        this.subscriptions = this.subscriptions.filter((live) => live !== subscription);
        resolve(how);
      },
    };
    this.subscriptions = [...this.subscriptions, subscription];
    abort.addEventListener('abort', onAbort, { once: true });
    return promise;
  }

  // A graceful stop of the daemon brings every deadline forward to now, so each wait ends with
  // the no-news result, and so does any wait that starts while running requests finish (ADR 0013).
  // Each wait ends in its own turn of the event loop: Bun 1.4.5 nests a native frame for each
  // response that completes in one microtask drain once its handler yielded before reading the
  // body, so thousands of waits ended at once overflowed the stack (#145).
  stop(): void {
    this.isStopped = true;
    for (const subscription of this.subscriptions) {
      setImmediate(() => subscription.end('deadline'));
    }
  }

  isWaiting(agent: AgentName): boolean {
    return this.subscriptions.some((subscription) => agent.equals(subscription.agent));
  }
}
