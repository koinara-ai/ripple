import type { GatedMessage, Message, MessageContent } from '@/messaging/domain/entities/Message';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import {
  initialStateOf,
  type Passage,
  type Refused,
  type RefusedMessage,
  refusalsOf,
  refusedMessagesOf,
} from '@/messaging/domain/services/passage';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { Body } from '@/messaging/domain/value-objects/Body';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import type { AgentLookupService } from './AgentLookupService';
import type { AuditService } from './AuditService';
import type { CommittedChanges } from './CommittedChanges';
import type { HookGateService, Prepared } from './HookGateService';
import type { MessageLookupService } from './MessageLookupService';
import { MessageMapper } from './MessageMapper';
import type { NewsService } from './NewsService';
import type { ReceiptDto } from './ReceiptDto';
import type { ReplyToMessageRequest } from './ReplyToMessageRequest';

type Stored =
  | { receipt: ReceiptDto; changes: CommittedChanges }
  | { refused: DomainError; messages: RefusedMessage[] };

type Passed = { message: GatedMessage; passage: Passage };

type ReplyDraft = {
  replier: AgentName;
  tokenHash: string;
  repliedTo: MessageId;
  kind: Kind;
  body: Body;
  idempotencyKey: Maybe<IdempotencyKey>;
};

// A reply goes to the other agent of the message it replies to, joins its conversation and
// acknowledges it when the replier received it (ADRs 0004 and 0006). Every rule is checked before
// the first save. With no command hook to run it takes one transaction; with one, the hooks run
// between two, and the second checks every rule again and decides alone (ADR 0025).
export class ReplyToMessageUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly messageLookup: MessageLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
    private readonly news: NewsService,
    private readonly gate: HookGateService,
    private readonly audit: AuditService,
  ) {}

  // The recipient learns of a new reply only after it is committed (ADR 0008). A replay stores
  // nothing, so it is no news.
  // A refusal by a hook is audited and raised only after its refusal record commits (ADR 0025).
  async execute(request: ReplyToMessageRequest): Promise<ReceiptDto> {
    const stored = await this.store(await this.draftOf(request));
    if ('refused' in stored) {
      this.audit.afterCommit({ refused: stored.messages });
      throw stored.refused;
    }
    this.news.afterCommit(stored.changes);
    this.audit.afterCommit(stored.changes);
    return stored.receipt;
  }

  private async draftOf(request: ReplyToMessageRequest): Promise<ReplyDraft> {
    return {
      kind: Kind.create(request.kind),
      body: Body.create(request.body),
      repliedTo: MessageId.create(request.message, 'message'),
      idempotencyKey: Maybe.fromNullable(request.idempotencyKey).map(IdempotencyKey.create),
      replier: AgentName.create(request.replier),
      tokenHash: await AgentToken.create(request.token).hash(),
    };
  }

  private async store(draft: ReplyDraft): Promise<Stored> {
    const first = await this.transaction.run(async (): Promise<Stored | { prepared: Prepared }> => {
      const checked = await this.check(draft);
      if ('stored' in checked) {
        return checked.stored;
      }
      const prepared = await this.gate.prepare(this.messageOf(draft, checked.original));
      if (!prepared.runsCommands) {
        const passage = await this.gate.pass(prepared.message, prepared.counts);
        return this.write(draft, checked.original, prepared.message, passage);
      }
      return { prepared };
    });
    if (!('prepared' in first)) {
      return first;
    }
    const { message, counts } = first.prepared;
    const passage = await this.gate.pass(message, counts);
    return this.transaction.run(() => this.writeAfterHooks(draft, message, passage));
  }

  // The chain's refusal wins over any rule failing now, unless the reply turned out to be a replay.
  private async writeAfterHooks(
    draft: ReplyDraft,
    message: GatedMessage,
    passage: Passage,
  ): Promise<Stored> {
    const [refused] = refusalsOf([{ message, passage }]);
    if (refused !== undefined) {
      const earlier = await this.earlierReply(draft);
      const passed = { message, passage };
      return earlier.fold(
        () => this.refuse(draft, refused, passed),
        async (found) =>
          found.repeats(this.contentOf(draft))
            ? this.replay(found)
            : this.refuse(draft, refused, passed),
      );
    }
    const checked = await this.check(draft);
    return 'stored' in checked
      ? checked.stored
      : this.write(draft, checked.original, message, passage);
  }

  // Every rule of a reply, in its order: the caller, the replay, the message replied to and the
  // reply rules, then its recipient.
  private async check(draft: ReplyDraft): Promise<{ stored: Stored } | { original: Message }> {
    await this.agentLookup.checkCaller(draft.replier, draft.tokenHash);
    const earlier = await this.earlierReply(draft);
    if (earlier.isSome()) {
      const found = earlier.getOrThrow();
      found.checkRepeatedBy(this.contentOf(draft));
      return { stored: this.replay(found) };
    }
    const original = await this.messageLookup.findSentOrReceivedBy(draft.replier, draft.repliedTo);
    original.checkRepliedBy(draft.replier, draft.kind);
    const recipient = original.otherAgentThan(draft.replier);
    (await this.agentRepository.findByName(recipient)).getOrThrow().checkReceivesMessages();
    return { original };
  }

  private earlierReply(draft: ReplyDraft): Promise<Maybe<Message>> {
    return draft.idempotencyKey.fold(
      () => Promise.resolve(Maybe.none<Message>()),
      (key) => this.messageRepository.findBySenderAndKey(draft.replier, key),
    );
  }

  private contentOf({ kind, body, repliedTo }: ReplyDraft): MessageContent {
    return { kind, body, replyTo: repliedTo };
  }

  private messageOf(draft: ReplyDraft, original: Message): GatedMessage {
    return {
      id: MessageId.generate(),
      kind: draft.kind,
      from: draft.replier,
      to: original.otherAgentThan(draft.replier),
      conversation: original.conversation(),
      replyTo: Maybe.some(original.id),
      trust: Maybe.none(),
      body: draft.body,
    };
  }

  private async write(
    draft: ReplyDraft,
    original: Message,
    message: GatedMessage,
    passage: Passage,
  ): Promise<Stored> {
    const [refused] = refusalsOf([{ message, passage }]);
    if (refused !== undefined) {
      return this.refuse(draft, refused, { message, passage });
    }
    const now = this.clock.now();
    const reply = original.reply({
      replier: draft.replier,
      kind: draft.kind,
      id: message.id,
      body: passage.body,
      trust: passage.trust,
      senderBody: passage.senderBody,
      rewritten: passage.rewritten,
      initialState: initialStateOf(passage.outcome),
      sentAt: now,
      idempotencyKey: draft.idempotencyKey,
    });
    // What acknowledging moves, asked before it moves anything (CQS).
    const acknowledged = [original].filter((message) => message.isOpenFor(draft.replier));
    if (original.isAddressedTo(draft.replier)) {
      original.acknowledgeBy(draft.replier, now);
    }
    original.settleBy(reply);
    await this.messageRepository.save(reply);
    await this.messageRepository.save(original);
    return { receipt: MessageMapper.toReceipt(reply), changes: { sent: [reply], acknowledged } };
  }

  private async refuse(draft: ReplyDraft, refused: Refused, passed: Passed): Promise<Stored> {
    await this.gate.recordRefusals(draft.replier, [refused]);
    return { refused: this.gate.refusalOf(refused), messages: refusedMessagesOf([passed]) };
  }

  // ADR 0005: the same content stores nothing new and answers the first receipt, even when the
  // reply was an answer that has since settled its question.
  private replay(earlier: Message): Stored {
    return { receipt: { ...MessageMapper.toReceipt(earlier), replay: true }, changes: {} };
  }
}
