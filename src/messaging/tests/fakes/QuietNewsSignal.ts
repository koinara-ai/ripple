import type { NewsSignal, SignalEnd } from '../../application/ports/NewsSignal';
import type { AgentName } from '../../domain/value-objects/AgentName';

// A stub of the news signal for the use cases that only raise it: the agents named wait, raising
// does nothing, and a subscription ends at its deadline at once. Tests spy on raise.
export class QuietNewsSignal implements NewsSignal {
  constructor(private readonly waitingAgents: string[] = []) {}

  raise(_agents: AgentName[]): void {}

  next(_agent: AgentName, _deadline: Date, _abort: AbortSignal): Promise<SignalEnd> {
    return Promise.resolve('deadline');
  }

  isWaiting(agent: AgentName): boolean {
    return this.waitingAgents.includes(agent.value);
  }
}
