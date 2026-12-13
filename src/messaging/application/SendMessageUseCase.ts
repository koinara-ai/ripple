import type { Agent } from '@/messaging/domain/entities/Agent';
import { type GatedMessage, Message } from '@/messaging/domain/entities/Message';
import { Send, type SendContent } from '@/messaging/domain/entities/Send';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import {
  initialStateOf,
  type Passage,
  type RefusedMessage,
  refusalsOf,
  refusedMessagesOf,
} from '@/messaging/domain/services/passage';
import { Address } from '@/messaging/domain/value-objects/Address';
import { Addresses } from '@/messaging/domain/value-objects/Addresses';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { Body } from '@/messaging/domain/value-objects/Body';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Reach } from '@/messaging/domain/value-objects/Reach';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';
import { mapNonEmpty, type NonEmptyList } from '@/shared/domain/NonEmptyList';
import type { AgentLookupService } from './AgentLookupService';
import type { AuditService } from './AuditService';
import type { HookGateService, Prepared } from './HookGateService';
import { MessageMapper } from './MessageMapper';
import type { NewsService } from './NewsService';
import type { ReachLookupService } from './ReachLookupService';
import type { ReceiptDto } from './ReceiptDto';
import type { SendMessageRequest } from './SendMessageRequest';

type Stored =
  | { receipts: NonEmptyList<ReceiptDto>; sent: Message[] }
  | { refused: DomainError; messages: RefusedMessage[] };

type SendDraft = {
  sender: AgentName;
  tokenHash: string;
  addresses: Addresses;
  kind: Kind;
  body: Body;
  idempotencyKey: Maybe<IdempotencyKey>;
};

type Passed = { message: GatedMessage; passage: Passage };

// A send stores one message for each agent it names, all or none, and answers one receipt each,
// in the order of the list (ADR 0026). With no command hook to run it takes one transaction; with
// one, the hooks run between two, and the second checks every rule again and decides alone
// (ADR 0025, "The send path with hooks").
export class SendMessageUseCase {
  constructor(
    private readonly agentLookup: AgentLookupService,
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
    private readonly news: NewsService,
    private readonly reachLookup: ReachLookupService,
    private readonly gate: HookGateService,
    private readonly audit: AuditService,
  ) {}

  // The recipients learn of their messages only after they are committed (ADR 0008). A replay
  // stores nothing, so it is no news.
  // A refusal by a hook is audited and raised only after its refusal records commit (ADR 0025).
  async execute(request: SendMessageRequest): Promise<NonEmptyList<ReceiptDto>> {
    const stored = await this.store(await this.draftOf(request));
    if ('refused' in stored) {
      this.audit.afterCommit({ refused: stored.messages });
      throw stored.refused;
    }
    this.news.afterCommit({ sent: stored.sent });
    this.audit.afterCommit({ sent: stored.sent });
    return stored.receipts;
  }

  private async draftOf(request: SendMessageRequest): Promise<SendDraft> {
    return {
      addresses: Addresses.create(request.to),
      kind: Kind.createForFirstMessage(request.kind),
      body: Body.create(request.body),
      idempotencyKey: Maybe.fromNullable(request.idempotencyKey).map(IdempotencyKey.create),
      sender: AgentName.create(request.sender),
      tokenHash: await AgentToken.create(request.token).hash(),
    };
  }

  // The first run checks every rule, draws each id and makes every count. With no command hook to
  // run, the chains run and the write happens in it; otherwise it writes nothing.
  private async store(draft: SendDraft): Promise<Stored> {
    const first = await this.transaction.run(
      async (): Promise<Stored | { prepared: NonEmptyList<Prepared> }> => {
        const checked = await this.check(draft);
        if ('stored' in checked) {
          return checked.stored;
        }
        const prepared = await Promise.all(
          mapNonEmpty(this.messagesOf(draft, checked.recipients), (message) =>
            this.gate.prepare(message),
          ),
        );
        if (!prepared.some(({ runsCommands }) => runsCommands)) {
          return this.write(draft, await this.passGates(prepared));
        }
        return { prepared };
      },
    );
    if (!('prepared' in first)) {
      return first;
    }
    const passed = await this.passGates(first.prepared);
    return this.transaction.run(() => this.writeAfterHooks(draft, passed));
  }

  // A chain's refusal wins over any rule failing now, unless the send turned out to be a replay.
  private async writeAfterHooks(draft: SendDraft, passed: NonEmptyList<Passed>): Promise<Stored> {
    if (refusalsOf(passed).length > 0) {
      const replay = await this.replayIfRepeated(draft);
      return replay.fold(
        () => this.write(draft, passed),
        async (stored) => stored,
      );
    }
    const checked = await this.check(draft);
    return 'stored' in checked ? checked.stored : this.write(draft, passed);
  }

  // Every rule of a send, in its order: the caller, the replay, then each recipient.
  private async check(
    draft: SendDraft,
  ): Promise<{ stored: Stored } | { recipients: NonEmptyList<AgentName> }> {
    await this.agentLookup.checkCaller(draft.sender, draft.tokenHash);
    const earlier = await this.earlierSend(draft);
    if (earlier.isSome()) {
      const { send, content } = earlier.getOrThrow();
      send.checkRepeatedBy(content);
      return { stored: this.replay(send) };
    }
    const recipients = await this.findRecipients(
      draft.addresses,
      await this.reachLookup.reachOf(draft.sender),
    );
    for (const recipient of recipients) {
      Message.checkNotSelf(draft.sender, recipient);
    }
    return { recipients };
  }

  private async replayIfRepeated(draft: SendDraft): Promise<Maybe<Stored>> {
    const earlier = await this.earlierSend(draft);
    return earlier.fold(
      () => Maybe.none(),
      ({ send, content }) => (send.repeats(content) ? Maybe.some(this.replay(send)) : Maybe.none()),
    );
  }

  private earlierSend(draft: SendDraft): Promise<Maybe<{ send: Send; content: SendContent }>> {
    type Earlier = Maybe<{ send: Send; content: SendContent }>;
    return draft.idempotencyKey.fold(
      async (): Promise<Earlier> => Maybe.none(),
      async (key): Promise<Earlier> => {
        const found = await this.messageRepository.findBySenderAndKey(draft.sender, key);
        if (found.isNone()) {
          return Maybe.none();
        }
        const first = found.getOrThrow();
        const send = Send.fromStored(first, await this.messageRepository.findSentWith(first.id));
        const { kind, body } = draft;
        return Maybe.some({ send, content: { to: draft.addresses.list(), kind, body, key } });
      },
    );
  }

  // Each message of a send goes through its own chains, with its own id and recipient (ADR 0025).
  private messagesOf(
    draft: SendDraft,
    recipients: NonEmptyList<AgentName>,
  ): NonEmptyList<GatedMessage> {
    return mapNonEmpty(recipients, (recipient) => {
      const id = MessageId.generate();
      return {
        id,
        kind: draft.kind,
        from: draft.sender,
        to: recipient,
        conversation: id,
        replyTo: Maybe.none(),
        trust: Maybe.none(),
        body: draft.body,
      };
    });
  }

  // The chains of a send's messages run at the same time, so the sender waits for the slowest.
  private passGates(prepared: NonEmptyList<Prepared>): Promise<NonEmptyList<Passed>> {
    return Promise.all(
      mapNonEmpty(prepared, async ({ message, counts }) => ({
        message,
        passage: await this.gate.pass(message, counts),
      })),
    );
  }

  // Refused by any chain, in the order of `to`: the records instead of any message.
  private async write(draft: SendDraft, passed: NonEmptyList<Passed>): Promise<Stored> {
    const refused = refusalsOf(passed);
    const [first] = refused;
    if (first !== undefined) {
      await this.gate.recordRefusals(draft.sender, refused);
      return { refused: this.gate.refusalOf(first), messages: refusedMessagesOf(passed) };
    }
    const send = Send.create({
      sender: draft.sender,
      deliveries: mapNonEmpty(passed, ({ message, passage }) => ({
        recipient: message.to,
        id: message.id,
        body: passage.body,
        trust: passage.trust,
        senderBody: passage.senderBody,
        rewritten: passage.rewritten,
        initialState: initialStateOf(passage.outcome),
      })),
      kind: draft.kind,
      sentAt: this.clock.now(),
      idempotencyKey: draft.idempotencyKey,
    });
    // One at a time, so the order of commit is the order of the list.
    for (const message of send.messages()) {
      await this.messageRepository.save(message);
    }
    return {
      receipts: mapNonEmpty(send.messages(), MessageMapper.toReceipt),
      sent: send.messages(),
    };
  }

  // Every address is judged for `@` first. Then each recipient is judged in the order given, so
  // the first one that fails names the refusal: outside the sender's reach, judged before what the
  // lookup found, then unknown, then removed (ADR 0042). The reach is read in the send's own
  // transaction, so a contact change that commits before it counts.
  private async findRecipients(
    addresses: Addresses,
    reach: Reach,
  ): Promise<NonEmptyList<AgentName>> {
    const judged = mapNonEmpty(addresses.list(), Address.create);
    const found = await Promise.all(
      mapNonEmpty(judged, async (address) => ({ address, agent: await this.findAgent(address) })),
    );
    return mapNonEmpty(found, ({ address, agent }) => {
      reach.checkAddressed(address);
      return this.judgeRecipient(address, agent);
    });
  }

  private findAgent(address: Address): Promise<Maybe<Agent>> {
    return address.agentName().fold(
      () => Promise.resolve(Maybe.none<Agent>()),
      (name) => this.agentRepository.findByName(name),
    );
  }

  private judgeRecipient(address: Address, found: Maybe<Agent>): AgentName {
    if (found.isNone()) {
      throw address.unknownRecipient();
    }
    const recipient = found.getOrThrow();
    recipient.checkReceivesMessages();
    return recipient.name;
  }

  // ADR 0005: the same content stores nothing new and answers the receipts of the earlier send.
  private replay(send: Send): Stored {
    return {
      receipts: mapNonEmpty(send.messages(), (message) => ({
        ...MessageMapper.toReceipt(message),
        replay: true,
      })),
      sent: [],
    };
  }
}
