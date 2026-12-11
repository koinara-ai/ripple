import type { Clock } from '../../shared/application/ports/Clock';
import type { Transaction } from '../../shared/application/ports/Transaction';
import type { Message } from '../domain/entities/Message';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import { batchLimit, resultLimit, takeBatch } from '../domain/services/unreadBatch';
import { AgentName } from '../domain/value-objects/AgentName';
import { MessageMapper } from './MessageMapper';
import type { MessageSummaryDto } from './MessageSummaryDto';
import type { NewsDto } from './NewsDto';
import type { WaitForNewsRequest } from './WaitForNewsRequest';

// The budget is measured on the result's text, its compact JSON (ADR 0017). unread_left gets the
// most room it can ever take, and each message or summary takes its JSON and a separating comma.
const roomForNews =
  resultLimit -
  JSON.stringify({ messages: [], abandoned: [], unread_left: Number.MAX_SAFE_INTEGER }).length;

const sizeInResult = (shape: object): number => JSON.stringify(shape).length + 1;

const sizeOfMessage = (message: Message): number => sizeInResult(MessageMapper.toMessage(message));

const sizeOfAll = (summaries: MessageSummaryDto[]): number =>
  summaries.reduce((size, summary) => size + sizeInResult(summary), 0);

export class WaitForNewsUseCase {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(request: WaitForNewsRequest): Promise<NewsDto> {
    const waiter = AgentName.create(request.waiter);
    return this.transaction.run(async () => {
      const abandoned = await this.messageRepository.findUntoldAbandonments(waiter);
      // A question abandoned before it was read is both: one instance takes both marks.
      const unread = (await this.messageRepository.findUnreadMessages(waiter, batchLimit)).map(
        (message) => abandoned.find((question) => question.id.equals(message.id)) ?? message,
      );
      const room = roomForNews - sizeOfAll(abandoned.map(MessageMapper.toSummary));
      const { taken } = takeBatch(unread, room, sizeOfMessage);
      const now = this.clock.now();
      for (const message of taken) {
        message.readBy(waiter, now);
        await this.messageRepository.save(message);
      }
      for (const question of abandoned) {
        question.tellAbandonmentTo(waiter, now);
        await this.messageRepository.save(question);
      }
      return {
        messages: taken.map(MessageMapper.toMessage),
        abandoned: abandoned.map(MessageMapper.toSummary),
        unread_left: await this.messageRepository.countUnreadMessages(waiter),
      };
    });
  }
}
