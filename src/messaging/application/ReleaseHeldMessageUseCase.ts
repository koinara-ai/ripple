import type { Message } from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { Address } from '@/messaging/domain/value-objects/Address';
import type { GateOutcome } from '@/messaging/domain/value-objects/GateState';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { Maybe } from '@/shared/domain/Maybe';
import type { AuditService } from './AuditService';
import type { CommittedChanges } from './CommittedChanges';
import type { HeldMessageLookupService } from './HeldMessageLookupService';
import type { HoldDecisionDto } from './HoldDecisionDto';
import type { HookGateService, Prepared, Remaining } from './HookGateService';
import type { NewsService } from './NewsService';
import type { ReachLookupService } from './ReachLookupService';

type Decision = { result: HoldDecisionDto; changes: CommittedChanges };

// The operator releases a held message: it runs, in the current deliver chain, every hook that has
// not run on it, the one that held it excepted. All pass: it arrives unread, in its place, and an
// answer settles its question if still pending. A refusal rejects it; a hold holds it again
// (ADR 0025). With no command hook to run it takes one transaction; with one, the hooks run between
// two, and the second checks again that the message is still held. The transaction that commits
// the release judges the sender's reach as a send does: a pair dropped while the message was held
// refuses the release, and the message stays held (ADR 0042).
export class ReleaseHeldMessageUseCase {
  constructor(
    private readonly heldLookup: HeldMessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly gate: HookGateService,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
    private readonly news: NewsService,
    private readonly audit: AuditService,
    private readonly reachLookup: ReachLookupService,
  ) {}

  async execute(id: string): Promise<HoldDecisionDto> {
    const messageId = MessageId.create(id, 'id');
    const { result, changes } = await this.release(messageId);
    this.news.afterCommit(changes);
    this.audit.afterCommit(changes);
    return result;
  }

  private async release(id: MessageId): Promise<Decision> {
    const first = await this.transaction.run(
      async (): Promise<Decision | { held: Message; prepared: Prepared }> => {
        const held = await this.findHeld(id);
        // Before any hook runs; the committing transaction checks again, in decide.
        await this.checkReach(held);
        const prepared = await this.gate.prepareRelease(held);
        if (!prepared.runsCommands) {
          return this.decide(held, await this.gate.passRemaining(held, prepared.counts));
        }
        return { held, prepared };
      },
    );
    if (!('held' in first)) {
      return first;
    }
    const remaining = await this.gate.passRemaining(first.held, first.prepared.counts);
    return this.transaction.run(async () => {
      const current = await this.findHeld(id);
      return current.isHeldAs(first.held)
        ? this.decide(current, remaining)
        : this.currentHoldOf(current);
    });
  }

  private async findHeld(id: MessageId): Promise<Message> {
    const message = await this.heldLookup.findHeld(id);
    message.checkHeld();
    return message;
  }

  // The refusal a send would give, with its code, worded for the operator, who can still reject it.
  // A reply or an answer is judged by its conversation, as `reply` is (ADR 0042): never refused.
  private async checkReach(message: Message): Promise<void> {
    if (message.isReply()) {
      return;
    }
    const sender = message.sender().value;
    const recipient = message.recipient().value;
    const reach = await this.reachLookup.reachOf(message.sender());
    reach.refusalOf(Address.create(recipient)).fold(
      () => {},
      (refusal) => {
        throw refusal.reworded(
          `${sender} can no longer send to "${recipient}": the message stays held. Reject it with ripple hold reject.`,
        );
      },
    );
  }

  // A competing release held the message again while these hooks ran: their verdict is about a
  // hold that no longer exists, so nothing is applied and the operator learns the current hold.
  private currentHoldOf(message: Message): Decision {
    const stoppedBy = message.holdOf().fold(
      // Stryker disable next-line ArrowFunction: a message found held always has a hold
      () => ({}),
      ({ hook, reason }) => ({ hook: hook.value, reason }),
    );
    return { result: { id: message.id.value, state: 'held', ...stoppedBy }, changes: {} };
  }

  private async decide(message: Message, remaining: Remaining): Promise<Decision> {
    await this.checkReach(message);
    const question = await this.heldLookup.findAnsweredQuestion(message);
    this.apply(message, remaining, question);
    if (remaining.outcome.verdict !== 'refuse' && remaining.left.rewrite.isSome()) {
      await this.markKeyHolderOf(message);
    }
    await this.messageRepository.save(message);
    await question.fold(
      async () => {},
      (answered) => this.messageRepository.save(answered),
    );
    const { outcome } = remaining;
    return { result: this.resultOf(message, outcome), changes: this.changesOf(message, outcome) };
  }

  // The rewrite mark sits on the message that holds the key: the released one when it was sent
  // alone, as the first of its send or as a reply, otherwise the first of its send (ADR 0025).
  private async markKeyHolderOf(message: Message): Promise<void> {
    await message.firstOfSend().fold(
      async () => message.markRewritten(),
      async (firstId) => {
        const first = (await this.messageRepository.findById(firstId)).getOrThrow();
        first.markRewritten();
        await this.messageRepository.save(first);
      },
    );
  }

  private apply(
    message: Message,
    { outcome, ran, left }: Remaining,
    question: Maybe<Message>,
  ): void {
    if (outcome.verdict === 'pass') {
      message.release(ran, left);
      // A question no longer pending arrives with its abandonment, which is not told apart.
      message.tellAbandonmentTo(message.recipient(), this.clock.now());
      question.fold(
        () => {},
        (answered) => answered.settleByReleased(message),
      );
      return;
    }
    if (outcome.verdict === 'refuse') {
      message.reject(ran);
      question.fold(
        () => {},
        (answered) => answered.freeHeldAnswer(),
      );
      return;
    }
    message.holdAgain({ ...outcome, hooksRun: ran, left });
  }

  private resultOf(message: Message, outcome: GateOutcome): HoldDecisionDto {
    const id = message.id.toPrimitives();
    if (outcome.verdict === 'pass') {
      return { id, state: 'unread' };
    }
    const stoppedBy = { hook: outcome.hook.value, reason: outcome.reason.value };
    return outcome.verdict === 'refuse'
      ? { id, state: 'rejected', ...stoppedBy }
      : { id, state: 'held', ...stoppedBy };
  }

  // A release is news to its recipient; a hold again or a rejection, a rejected question's
  // included, to its sender (ADR 0025).
  private changesOf(message: Message, outcome: GateOutcome): CommittedChanges {
    return outcome.verdict === 'pass' ? { released: [message] } : { heldOrRejected: [message] };
  }
}
