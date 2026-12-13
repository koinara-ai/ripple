import type { Message } from '@/messaging/domain/entities/Message';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FakeFailingMessageRepository } from './FakeFailingMessageRepository';

// The store as it is, recording the limit each read of untold holds asks for, so a test shows how
// many rows a take may load, and each pair a count of messages reads, so a test shows which counts
// a send makes.
export class FakeRecordingMessageRepository extends FakeFailingMessageRepository {
  private readonly limits: number[] = [];
  private readonly countedPairs: string[] = [];

  override countMessagesBetween(first: AgentName, second: AgentName, since: Date): Promise<number> {
    this.countedPairs.push(`${first.value}-${second.value}`);
    return super.countMessagesBetween(first, second, since);
  }

  counted(): string[] {
    return [...this.countedPairs];
  }

  override findUntoldHolds(sender: AgentName, limit: number): Promise<Message[]> {
    this.limits.push(limit);
    return super.findUntoldHolds(sender, limit);
  }

  untoldHoldLimits(): number[] {
    return [...this.limits];
  }
}
