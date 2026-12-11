import { DomainError } from '../../shared/domain/DomainError';
import type { Message } from '../domain/entities/Message';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import type { AgentName } from '../domain/value-objects/AgentName';
import type { MessageId } from '../domain/value-objects/MessageId';

// Finds a message an agent names. An agent may touch only the messages it sent or received, and
// one it may not touch reads the same as one that does not exist (ADRs 0004 and 0006).
export class MessageLookupService {
  constructor(private readonly messageRepository: MessageRepository) {}

  async findSentOrReceivedBy(agent: AgentName, id: MessageId): Promise<Message> {
    const found = await this.messageRepository.findById(id);
    if (found.isNone() || !found.getOrThrow().isSentOrReceivedBy(agent)) {
      throw DomainError.createNotFound(
        'message_unknown',
        `${id.value} is not a message you sent or received.`,
        { id: id.value },
      );
    }
    return found.getOrThrow();
  }
}
