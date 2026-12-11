import type { NewsSignal, SignalEnd } from '../../application/ports/NewsSignal';
import type { AgentName } from '../../domain/value-objects/AgentName';

type Subscription = { agent: AgentName; end: (how: SignalEnd) => void };

// The news signal of one daemon process: its waits subscribe in memory, and nothing survives a
// restart, which loses nothing a wait needs (ADR 0008).
export class InProcessNewsSignal implements NewsSignal {
  private subscriptions: Subscription[] = [];

  raise(agents: AgentName[]): void {
    const raised = this.subscriptions.filter((subscription) =>
      agents.some((agent) => agent.equals(subscription.agent)),
    );
    for (const subscription of raised) {
      subscription.end('raised');
    }
  }

  next(agent: AgentName, _deadline: Date, abort: AbortSignal): Promise<SignalEnd> {
    if (abort.aborted) {
      return Promise.resolve('aborted');
    }
    const { promise, resolve } = Promise.withResolvers<SignalEnd>();
    const onAbort = () => subscription.end('aborted');
    const subscription: Subscription = {
      agent,
      end: (how) => {
        abort.removeEventListener('abort', onAbort);
        this.subscriptions = this.subscriptions.filter((live) => live !== subscription);
        resolve(how);
      },
    };
    this.subscriptions = [...this.subscriptions, subscription];
    abort.addEventListener('abort', onAbort, { once: true });
    return promise;
  }

  isWaiting(agent: AgentName): boolean {
    return this.subscriptions.some((subscription) => agent.equals(subscription.agent));
  }
}
