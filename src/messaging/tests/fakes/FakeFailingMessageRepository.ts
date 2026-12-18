import type { Conversation } from '@/messaging/domain/entities/Conversation';
import type { Message } from '@/messaging/domain/entities/Message';
import {
  InMemoryMessageRepository,
  type MessageRepository,
} from '@/messaging/domain/repositories/MessageRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import type { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { MessageSearch } from '@/messaging/domain/value-objects/MessageSearch';
import type { Maybe } from '@/shared/domain/Maybe';

// The in-memory store, whose n-th save from a given point fails with a given error, so a test shows
// that a step which moves shared state, even halfway through a batch, fails its caller, whose
// transaction then rolls back. Every other call goes to the store as it is.
export class FakeFailingMessageRepository implements MessageRepository {
  private failing: { savesLeft: number; failure: Error } | undefined;

  constructor(private readonly store: MessageRepository = new InMemoryMessageRepository()) {}

  failSave(nth: number, failure: Error): void {
    this.failing = { savesLeft: nth, failure };
  }

  async save(message: Message): Promise<void> {
    if (this.failing !== undefined) {
      this.failing.savesLeft -= 1;
      if (this.failing.savesLeft === 0) {
        const { failure } = this.failing;
        this.failing = undefined;
        throw failure;
      }
    }
    await this.store.save(message);
  }

  findById(id: MessageId): Promise<Maybe<Message>> {
    return this.store.findById(id);
  }

  findBySenderAndKey(sender: AgentName, key: IdempotencyKey): Promise<Maybe<Message>> {
    return this.store.findBySenderAndKey(sender, key);
  }

  findSentWith(first: MessageId): Promise<Message[]> {
    return this.store.findSentWith(first);
  }

  findOpenMessages(
    recipient: AgentName,
    after: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]> {
    return this.store.findOpenMessages(recipient, after, limit);
  }

  countOpenMessages(recipient: AgentName): Promise<number> {
    return this.store.countOpenMessages(recipient);
  }

  findUnreadMessages(recipient: AgentName, limit: number): Promise<Message[]> {
    return this.store.findUnreadMessages(recipient, limit);
  }

  countUnreadMessages(recipient: AgentName): Promise<number> {
    return this.store.countUnreadMessages(recipient);
  }

  findMessages(after: Maybe<MessageId>, limit: number): Promise<Message[]> {
    return this.store.findMessages(after, limit);
  }

  findLatestMessages(limit: number): Promise<Message[]> {
    return this.store.findLatestMessages(limit);
  }

  findConversationMessages(
    conversation: MessageId,
    after: Maybe<MessageId>,
    limit: number,
    visibleTo: Maybe<AgentName>,
  ): Promise<Message[]> {
    return this.store.findConversationMessages(conversation, after, limit, visibleTo);
  }

  findConversations(
    agent: AgentName,
    before: Maybe<MessageId>,
    limit: number,
  ): Promise<Conversation[]> {
    return this.store.findConversations(agent, before, limit);
  }

  findMatchingMessages(
    search: MessageSearch,
    before: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]> {
    return this.store.findMatchingMessages(search, before, limit);
  }

  findPendingQuestions(agent: AgentName): Promise<Message[]> {
    return this.store.findPendingQuestions(agent);
  }

  findUntoldAbandonments(agent: AgentName): Promise<Message[]> {
    return this.store.findUntoldAbandonments(agent);
  }

  findHeld(after: Maybe<MessageId>, limit: number): Promise<Message[]> {
    return this.store.findHeld(after, limit);
  }

  findWaiting(after: Maybe<MessageId>, limit: number): Promise<Message[]> {
    return this.store.findWaiting(after, limit);
  }

  findHeldFor(recipient: AgentName): Promise<Message[]> {
    return this.store.findHeldFor(recipient);
  }

  findUntoldHolds(sender: AgentName, limit: number): Promise<Message[]> {
    return this.store.findUntoldHolds(sender, limit);
  }

  countUntoldHolds(sender: AgentName): Promise<number> {
    return this.store.countUntoldHolds(sender);
  }

  countMessagesBetween(one: AgentName, other: AgentName, since: Date): Promise<number> {
    return this.store.countMessagesBetween(one, other, since);
  }
}
