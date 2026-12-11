import type { Message } from '@/messaging/domain/entities/Message';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Kind } from '@/messaging/domain/value-objects/Kind';
import type { SearchText } from '@/messaging/domain/value-objects/SearchText';
import { DomainError } from '@/shared/domain/DomainError';
import type { Maybe } from '@/shared/domain/Maybe';

export type SearchCriteria = {
  agent: AgentName;
  text: Maybe<SearchText>;
  sender: Maybe<AgentName>;
  kind: Maybe<Kind>;
};

// ADR 0027: what an agent searches for among the messages it sent or received, whatever the other
// agent's status. Every criterion given must hold, and at least one is given.
export class MessageSearch {
  private constructor(
    readonly agent: AgentName,
    readonly sender: Maybe<AgentName>,
    readonly kind: Maybe<Kind>,
    private readonly text: Maybe<SearchText>,
  ) {}

  // Callers check the criteria before they read anything, so a search without one is refused
  // whatever the agent.
  static checkCriteria(criteria: Omit<SearchCriteria, 'agent'>): void {
    if (criteria.text.isNone() && criteria.sender.isNone() && criteria.kind.isNone()) {
      throw DomainError.createValidation(
        'invalid_argument',
        'Give text, from or kind: search needs at least one.',
        { argument: 'text' },
      );
    }
  }

  static create(criteria: SearchCriteria): MessageSearch {
    MessageSearch.checkCriteria(criteria);
    return new MessageSearch(criteria.agent, criteria.sender, criteria.kind, criteria.text);
  }

  matches(message: Message): boolean {
    return (
      message.isSentOrReceivedBy(this.agent) &&
      this.sender.fold(
        () => true,
        (sender) => message.isSentBy(sender),
      ) &&
      this.kind.fold(
        () => true,
        (wanted) => message.isOfKind(wanted),
      ) &&
      this.text.fold(
        () => true,
        (text) => message.bodyHolds(text),
      )
    );
  }
}
