import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { MessageSearch } from '@/messaging/domain/value-objects/MessageSearch';
import { SearchText } from '@/messaging/domain/value-objects/SearchText';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import type { AgentLookupService } from './AgentLookupService';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { SearchMessagesRequest } from './SearchMessagesRequest';
import type { SearchResultDto } from './SearchResultDto';

const refuseSender = (from: string): never => {
  throw DomainError.createValidation(
    'invalid_argument',
    `No agent is named "${from}". The agents tool and ripple agent list show the names.`,
    { argument: 'from' },
  );
};

// Finds the messages an agent sent or received by words of the body, sender and kind, newest
// first, without content and without changing anything (ADRs 0004 and 0027), for its agent and for
// the operator alike.
export class SearchMessagesUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly messageLookup: MessageLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
  ) {}

  async execute(request: SearchMessagesRequest): Promise<SearchResultDto> {
    const pageSize = 50;
    const text = Maybe.fromNullable(request.text).map(SearchText.create);
    const kind = Maybe.fromNullable(request.kind).map(Kind.create);
    const sender = Maybe.fromNullable(request.from).map((from) =>
      AgentName.parse(from).fold(
        () => refuseSender(from),
        (name) => name,
      ),
    );
    const before = Maybe.fromNullable(request.cursor).map((id) => MessageId.create(id, 'cursor'));
    MessageSearch.checkCriteria({ text, sender, kind });
    return this.transaction.run(async () => {
      const agent = (await this.agentLookup.findNamed(request.agent)).name;
      const search = MessageSearch.create({ agent, text, sender, kind });
      await this.checkSender(sender);
      await this.messageLookup.checkCursor(agent, before);
      // One more than a page tells whether another page follows.
      const found = await this.messageRepository.findMatchingMessages(search, before, pageSize + 1);
      const page = found.slice(0, pageSize);
      const last = page.at(-1);
      return {
        messages: page.map(MessageMapper.toSummary),
        ...(found.length > pageSize && last !== undefined
          ? { next_cursor: last.id.toPrimitives() }
          : {}),
      };
    });
  }

  // A sender no agent has is refused rather than found to have sent nothing, so a typo shows.
  private async checkSender(sender: Maybe<AgentName>): Promise<void> {
    if (sender.isNone()) {
      return;
    }
    const name = sender.getOrThrow();
    const found = await this.agentRepository.findByName(name);
    if (found.isNone()) {
      refuseSender(name.value);
    }
  }
}
