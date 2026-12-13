import type { Message } from '@/messaging/domain/entities/Message';
import { Refusal } from '@/messaging/domain/entities/Refusal';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { RefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Body } from '@/messaging/domain/value-objects/Body';
import { type GateOutcome, GateState } from '@/messaging/domain/value-objects/GateState';
import type { Hook, HookSubject, Verdict } from '@/messaging/domain/value-objects/Hook';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import type { HookSet } from '@/messaging/domain/value-objects/HookSet';
import type { Rate } from '@/messaging/domain/value-objects/Rate';
import type { Clock } from '@/shared/application/ports/Clock';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';

// One message at the gates: its sender, its own recipient, its kind and its body.
export type GatedMessage = HookSubject & { body: Body };

export type Refused = Extract<GateOutcome, { verdict: 'refuse' }> & { to: AgentName };

const allow: Verdict = { decision: 'allow' };

// Runs the hooks of the gates for one message, in the caller's transaction, so each `rate` counts
// the store as the write will find it (ADRs 0012 and 0025). With built-in hooks only, a send or a
// reply runs in one transaction.
export class HookGateService {
  constructor(
    private readonly hookSet: HookSet,
    private readonly messageRepository: MessageRepository,
    private readonly refusalRepository: RefusalRepository,
    private readonly clock: Clock,
  ) {}

  // The send gate, then the deliver gate on what the send gate let through.
  async judge(message: GatedMessage): Promise<GateOutcome> {
    const unstored = Maybe.none<Date>();
    const sendChain = this.hookSet.chainOf('send');
    const sent = await this.run(sendChain, message, GateState.open(message.body), unstored);
    if (sent.outcome().verdict !== 'pass') {
      return sent.outcome();
    }
    const deliverChain = this.hookSet.chainOf('deliver');
    return (await this.run(deliverChain, message, sent.nextGate(), unstored)).outcome();
  }

  // What a release runs: every hook of the current deliver chain that has not run on the stored
  // message, the one that held it included in the hooks to skip, with the hooks it ran. Its rate
  // counts leave the message itself out, as for a message not stored yet (ADR 0025).
  async judgeRemaining(message: Message): Promise<{ outcome: GateOutcome; ran: HookName[] }> {
    const skip = message.hooksAlreadyRun();
    const remaining = this.hookSet
      .chainOf('deliver')
      .filter((hook) => !skip.some((name) => name.equals(hook.name)));
    const gated = message.atTheGates();
    const stored = Maybe.some(message.sentAt());
    const state = await this.run(remaining, gated, GateState.open(gated.body), stored);
    return { outcome: state.outcome(), ran: state.ran() };
  }

  // A refused send leaves one refusal record for each refusing chain, in the run that would have
  // stored its messages (ADR 0025).
  async recordRefusals(sender: AgentName, refused: Refused[]): Promise<void> {
    const refusedAt = this.clock.now();
    for (const { to, hook } of refused) {
      await this.refusalRepository.save(Refusal.record({ sender, recipient: to, refusedAt, hook }));
    }
  }

  // What the sender learns of a refusal: the hook, the reason and the recipient only when the
  // hook's tell_sender allows it (ADR 0025).
  refusalOf({ hook, reason, tellSender, to }: Refused): DomainError {
    const next =
      'No message was stored. Change the message and send it again, or tell your operator.';
    return tellSender
      ? DomainError.createConflict(
          'message_refused',
          `The hook ${hook.value} refused this message: ${reason.value} ${next}`,
          { hook: hook.value, reason: reason.value, to: to.value },
        )
      : DomainError.createConflict('message_refused', `A hook refused this message. ${next}`);
  }

  // `stored` is when the message was sent, once it is stored: a release's.
  private async run(
    chain: Hook[],
    message: GatedMessage,
    start: GateState,
    stored: Maybe<Date>,
  ): Promise<GateState> {
    let state = start;
    for (const hook of chain) {
      if (state.isOver()) {
        break;
      }
      state = state.fold(hook, await this.verdictOf(hook, message, stored));
    }
    return state;
  }

  // A hook decides only when its filters and its rate match the message.
  private async verdictOf(
    hook: Hook,
    message: GatedMessage,
    stored: Maybe<Date>,
  ): Promise<Verdict> {
    if (!hook.matches(message)) {
      return allow;
    }
    const isReached = await hook.rate().fold(
      async () => true,
      async (rate) => rate.isReachedBy(await this.countWithin(message, rate, stored)),
    );
    return isReached ? hook.verdict() : allow;
  }

  // The messages and the refusal records between the pair, never the message being judged: a
  // send's is not stored yet, and a release's is taken out of the count (ADR 0025).
  private async countWithin(
    { from, to }: GatedMessage,
    rate: Rate,
    stored: Maybe<Date>,
  ): Promise<number> {
    const since = rate.countsSince(this.clock.now());
    const messages = await this.messageRepository.countMessagesBetween(from, to, since);
    const refusals = await this.refusalRepository.countBetween(from, to, since);
    const itself = stored.fold(
      () => 0,
      (sentAt) => (sentAt >= since ? 1 : 0),
    );
    return messages + refusals - itself;
  }
}
