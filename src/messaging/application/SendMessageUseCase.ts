import type { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { Send, type SendContent } from '@/messaging/domain/entities/Send';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { Address } from '@/messaging/domain/value-objects/Address';
import { Addresses } from '@/messaging/domain/value-objects/Addresses';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { Body } from '@/messaging/domain/value-objects/Body';
import type { GateOutcome } from '@/messaging/domain/value-objects/GateState';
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
import type { HookGateService } from './HookGateService';
import { MessageMapper } from './MessageMapper';
import type { NewsService } from './NewsService';
import type { ReachLookupService } from './ReachLookupService';
import type { ReceiptDto } from './ReceiptDto';
import type { SendMessageRequest } from './SendMessageRequest';

type Stored = { receipts: NonEmptyList<ReceiptDto>; sent: Message[] } | { refused: DomainError };

// A send stores one message for each agent it names, all or none, and answers one receipt each,
// in the order of the list (ADR 0026).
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
  ) {}

  // The recipients learn of their messages only after they are committed (ADR 0008). A replay
  // stores nothing, so it is no news.
  // A refusal by a hook is raised only after its refusal records commit (ADR 0025).
  async execute(request: SendMessageRequest): Promise<NonEmptyList<ReceiptDto>> {
    const stored = await this.store(request);
    if ('refused' in stored) {
      throw stored.refused;
    }
    this.news.afterCommit({ sent: stored.sent });
    return stored.receipts;
  }

  private async store(request: SendMessageRequest): Promise<Stored> {
    const addresses = Addresses.create(request.to);
    const kind = Kind.createForFirstMessage(request.kind);
    const body = Body.create(request.body);
    const idempotencyKey = Maybe.fromNullable(request.idempotencyKey).map(IdempotencyKey.create);
    const sender = AgentName.create(request.sender);
    const tokenHash = await AgentToken.create(request.token).hash();
    return this.transaction.run(async () => {
      await this.agentLookup.checkCaller(sender, tokenHash);
      const earlier = await idempotencyKey.fold(
        () => Promise.resolve(Maybe.none<{ first: Message; key: IdempotencyKey }>()),
        async (key) =>
          (await this.messageRepository.findBySenderAndKey(sender, key)).map((first) => ({
            first,
            key,
          })),
      );
      if (earlier.isSome()) {
        const { first, key } = earlier.getOrThrow();
        return {
          receipts: await this.replay(first, { to: addresses.list(), kind, body, key }),
          sent: [],
        };
      }
      const recipients = await this.findRecipients(
        addresses,
        await this.reachLookup.reachOf(sender),
      );
      for (const recipient of recipients) {
        Message.checkNotSelf(sender, recipient);
      }
      const judged = await this.judge({ sender, recipients, kind, body });
      const refused = judged.flatMap(({ outcome, recipient }) =>
        outcome.verdict === 'refuse' ? [{ ...outcome, to: recipient }] : [],
      );
      const [first] = refused;
      if (first !== undefined) {
        await this.gate.recordRefusals(sender, refused);
        return { refused: this.gate.refusalOf(first) };
      }
      const send = Send.create({
        sender,
        deliveries: mapNonEmpty(judged, ({ recipient, outcome }) => ({
          recipient,
          id: MessageId.generate(),
          // shortcut: a built-in hook never rewrites the body; #195 takes a command hook's.
          body,
          trust: Maybe.none(),
          initialState:
            outcome.verdict === 'hold' ? { state: 'held', ...outcome } : { state: 'unread' },
        })),
        kind,
        sentAt: this.clock.now(),
        idempotencyKey,
      });
      // One at a time, so the order of commit is the order of the list.
      for (const message of send.messages()) {
        await this.messageRepository.save(message);
      }
      return {
        receipts: mapNonEmpty(send.messages(), MessageMapper.toReceipt),
        sent: send.messages(),
      };
    });
  }

  // Each message of a send goes through its own chains, with its own recipient (ADR 0025).
  private judge({
    sender,
    recipients,
    kind,
    body,
  }: {
    sender: AgentName;
    recipients: NonEmptyList<AgentName>;
    kind: Kind;
    body: Body;
  }): Promise<NonEmptyList<{ recipient: AgentName; outcome: GateOutcome }>> {
    return Promise.all(
      mapNonEmpty(recipients, async (recipient) => ({
        recipient,
        outcome: await this.gate.judge({ from: sender, to: recipient, kind, body }),
      })),
    );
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
  private async replay(first: Message, content: SendContent): Promise<NonEmptyList<ReceiptDto>> {
    const send = Send.fromStored(first, await this.messageRepository.findSentWith(first.id));
    send.checkRepeatedBy(content);
    return mapNonEmpty(send.messages(), (message) => ({
      ...MessageMapper.toReceipt(message),
      replay: true,
    }));
  }
}
