import type { NewsSignal, SignalEnd } from '@/messaging/application/ports/NewsSignal';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// A stub of the news signal for the use cases that only raise it. The agents named wait until a
// raise ends their waits, as the port's contract says, and a subscription ends at its deadline at
// once. Tests spy on raise.
export class QuietNewsSignal implements NewsSignal {
  constructor(private waitingAgents: string[] = []) {}

  raise(agents: AgentName[]): void {
    this.waitingAgents = this.waitingAgents.filter(
      (waiting) => !agents.some((agent) => agent.value === waiting),
    );
  }

  next(_agent: AgentName, _deadline: Date, _abort: AbortSignal): Promise<SignalEnd> {
    return Promise.resolve('deadline');
  }

  isWaiting(agent: AgentName): boolean {
    return this.waitingAgents.includes(agent.value);
  }
}
