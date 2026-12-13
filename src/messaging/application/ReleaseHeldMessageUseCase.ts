import type { Message } from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { GateOutcome } from '@/messaging/domain/value-objects/GateState';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import type { Maybe } from '@/shared/domain/Maybe';
import type { HeldMessageLookupService } from './HeldMessageLookupService';
import type { HoldDecisionDto } from './HoldDecisionDto';
import type { HookGateService } from './HookGateService';
import type { CommittedChanges, NewsService } from './NewsService';

type Decision = { result: HoldDecisionDto; changes: CommittedChanges };

// The operator releases a held message: it runs, in the current deliver chain, every hook that has
// not run on it, the one that held it excepted, in one transaction (built-in hooks only; a command
// hook's two runs come with #195). All pass: it arrives unread, in its place, and an answer settles
// its question if still pending. A refusal rejects it; a hold holds it again (ADR 0025).
export class ReleaseHeldMessageUseCase {
  constructor(
    private readonly heldLookup: HeldMessageLookupService,
    private readonly messageRepository: MessageRepository,
    private readonly gate: HookGateService,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
    private readonly news: NewsService,
  ) {}

  async execute(id: string): Promise<HoldDecisionDto> {
    const messageId = MessageId.create(id, 'id');
    const { result, changes } = await this.transaction.run(() => this.release(messageId));
    this.news.afterCommit(changes);
    return result;
  }

  private async release(id: MessageId): Promise<Decision> {
    const message = await this.heldLookup.findHeld(id);
    const question = await this.heldLookup.findAnsweredQuestion(message);
    const { outcome, ran } = await this.gate.judgeRemaining(message);
    this.apply(message, outcome, ran, question);
    await this.messageRepository.save(message);
    await question.fold(
      async () => {},
      (answered) => this.messageRepository.save(answered),
    );
    return { result: this.resultOf(message, outcome), changes: this.changesOf(message, outcome) };
  }

  private apply(
    message: Message,
    outcome: GateOutcome,
    ran: HookName[],
    question: Maybe<Message>,
  ): void {
    if (outcome.verdict === 'pass') {
      message.release(ran);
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
    message.holdAgain({ ...outcome, hooksRun: ran });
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
