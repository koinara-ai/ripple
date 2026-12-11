import type { Transaction } from '../../shared/application/ports/Transaction';
import { DomainError } from '../../shared/domain/DomainError';
import { Maybe } from '../../shared/domain/Maybe';
import type { AgentRepository } from '../domain/repositories/AgentRepository';
import type { MessageRepository } from '../domain/repositories/MessageRepository';
import type { AgentName } from '../domain/value-objects/AgentName';
import { MessageId } from '../domain/value-objects/MessageId';
import { AgentLookupService } from './AgentLookupService';
import type { InboxDto } from './InboxDto';
import { MessageMapper } from './MessageMapper';

const pageSize = 100;

// Lists an inbox without changing anything (ADR 0004), for its agent and for the operator alike.
export class ListInboxUseCase {
  private readonly agentLookup: AgentLookupService;

  constructor(
    agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {
    this.agentLookup = new AgentLookupService(agentRepository);
  }

  async execute(agent: string, cursor?: string): Promise<InboxDto> {
    const after = Maybe.fromNullable(cursor).map((id) => MessageId.create(id, 'cursor'));
    return this.transaction.run(async () => {
      const recipient = (await this.agentLookup.findNamed(agent)).name;
      await this.checkCursor(after, recipient);
      // One more than a page tells whether another page follows.
      const [listed, open] = await Promise.all([
        this.messageRepository.findOpenMessages(recipient, after, pageSize + 1),
        this.messageRepository.countOpenMessages(recipient),
      ]);
      const page = listed.slice(0, pageSize);
      const last = page.at(-1);
      return {
        messages: page.map(MessageMapper.toSummary),
        open,
        ...(listed.length > pageSize && last !== undefined
          ? { next_cursor: last.id.toPrimitives() }
          : {}),
      };
    });
  }

  // A page starts after a message the agent sent or received, as the previous page ended.
  private async checkCursor(after: Maybe<MessageId>, agent: AgentName): Promise<void> {
    if (after.isNone()) {
      return;
    }
    const cursor = after.getOrThrow();
    const message = await this.messageRepository.findById(cursor);
    if (message.isNone() || !message.getOrThrow().isSentOrReceivedBy(agent)) {
      throw DomainError.createValidation(
        'invalid_argument',
        `cursor must be the next_cursor of an earlier page: ${cursor.value} is not a message ${agent.value} sent or received.`,
        { argument: 'cursor' },
      );
    }
  }
}
