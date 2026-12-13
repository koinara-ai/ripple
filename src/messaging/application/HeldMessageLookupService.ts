import type { Message } from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';

// Finds the message the operator decides, refused when it names no message or one not held
// (ADR 0025), and the question it answers, which its decision may settle or free.
export class HeldMessageLookupService {
  constructor(private readonly messageRepository: MessageRepository) {}

  async findHeld(id: MessageId): Promise<Message> {
    const found = await this.messageRepository.findById(id);
    if (found.isNone()) {
      throw DomainError.createNotFound('message_unknown', `No message has the id ${id.value}.`, {
        id: id.value,
      });
    }
    // Each decision refuses a message that is not held (Message).
    return found.getOrThrow();
  }

  async findAnsweredQuestion(answer: Message): Promise<Maybe<Message>> {
    return answer.answeredQuestion().fold(
      async () => Maybe.none<Message>(),
      (question) => this.messageRepository.findById(question),
    );
  }
}
