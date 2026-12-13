import type { Message } from '@/messaging/domain/entities/Message';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FakeFailingMessageRepository } from './FakeFailingMessageRepository';

// The store as it is, recording the limit each read of untold holds asks for, so a test shows how
// many rows a take may load.
export class FakeRecordingMessageRepository extends FakeFailingMessageRepository {
  private readonly limits: number[] = [];

  override findUntoldHolds(sender: AgentName, limit: number): Promise<Message[]> {
    this.limits.push(limit);
    return super.findUntoldHolds(sender, limit);
  }

  untoldHoldLimits(): number[] {
    return [...this.limits];
  }
}
