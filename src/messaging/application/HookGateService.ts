import type { GatedMessage, HooksLeft, Message } from '@/messaging/domain/entities/Message';
import { Refusal } from '@/messaging/domain/entities/Refusal';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { RefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import type { Passage, Refused } from '@/messaging/domain/services/passage';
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
import type { AuditEvents } from './ports/AuditEvents';
import type { CommandHooks } from './ports/CommandHooks';

// The `rate` count of each built-in hook whose filters match a message, by the hook's name, made
// in a transaction and used wherever the chains run (ADRs 0012 and 0025).
export type RateCounts = ReadonlyMap<string, number>;

export type Prepared = { message: GatedMessage; counts: RateCounts; runsCommands: boolean };

// What a release's remaining hooks did: their outcome, the hooks they ran and what they left.
export type Remaining = { outcome: GateOutcome; ran: HookName[]; left: HooksLeft };

const allow: Verdict = { decision: 'allow' };

// Runs the hooks of the gates for one message (ADR 0025). Built-in hooks decide in the daemon on
// the counts made in a transaction; command hooks run through the command-hooks port, which a use
// case awaits outside any transaction, since a hook process may take up to its timeout (ADR 0012).
// Every failure verdict reaches the audit events, whatever its on_failure, as the chain folds it.
export class HookGateService {
  constructor(
    private readonly hookSet: HookSet,
    private readonly messageRepository: MessageRepository,
    private readonly refusalRepository: RefusalRepository,
    private readonly clock: Clock,
    private readonly commandHooks: CommandHooks,
    private readonly auditEvents: AuditEvents,
  ) {}

  // A message ready for its gates: the counts its chains need, made in the caller's transaction,
  // and whether its chains must run outside one, because a command hook of either gate matches it
  // by its filters (a command hook has no rate).
  async prepare(message: GatedMessage): Promise<Prepared> {
    const chains = this.chainsOfSend();
    const counts = await this.count(chains, message, Maybe.none());
    return { message, counts, runsCommands: this.hasMatchingCommand(chains, message) };
  }

  // The send gate, then the deliver gate on what the send gate let through.
  async pass(message: GatedMessage, counts: RateCounts): Promise<Passage> {
    const sent = await this.run(
      this.hookSet.chainOf('send'),
      message,
      counts,
      GateState.open(message.body),
    );
    if (sent.outcome().verdict !== 'pass') {
      return this.passageOf(sent);
    }
    const delivered = await this.run(
      this.hookSet.chainOf('deliver'),
      message,
      counts,
      sent.nextGate(),
    );
    return {
      ...this.passageOf(delivered),
      rewritten: sent.isRewritten() || delivered.isRewritten(),
      senderBody: delivered.isRewritten() ? Maybe.some(sent.bodyLeft()) : Maybe.none(),
    };
  }

  // A release ready for its remaining hooks. Their counts leave the message itself out, as for a
  // message not stored yet (ADR 0025).
  async prepareRelease(message: Message): Promise<Prepared> {
    const remaining = this.remainingOf(message);
    const gated = message.atTheGates();
    const counts = await this.count(remaining, gated, Maybe.some(message.sentAt()));
    return { message: gated, counts, runsCommands: this.hasMatchingCommand(remaining, gated) };
  }

  // What a release runs: every hook of the current deliver chain that has not run on the stored
  // message, the one that held it included in the hooks to skip, with the hooks it ran and what
  // they left.
  async passRemaining(message: Message, counts: RateCounts): Promise<Remaining> {
    const gated = message.atTheGates();
    const start = GateState.open(gated.body, gated.trust);
    const state = await this.run(this.remainingOf(message), gated, counts, start);
    const rewrite = state.isRewritten() ? Maybe.some(state.bodyLeft()) : Maybe.none<Body>();
    return { outcome: state.outcome(), ran: state.ran(), left: { rewrite, trust: state.trust() } };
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
  // hook's tell_sender allows it (ADR 0025). A send hook that failed closed is `hook_failed`.
  refusalOf({ hook, reason, tellSender, to, failed }: Refused): DomainError {
    if (failed) {
      const next = 'Send it again once, and tell your operator if it fails again.';
      return tellSender
        ? DomainError.createConflict(
            'hook_failed',
            `The hook ${hook.value} could not check this message, so no message was stored. ${next}`,
            { hook: hook.value },
          )
        : DomainError.createConflict(
            'hook_failed',
            `A hook could not check this message, so no message was stored. ${next}`,
          );
    }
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

  private chainsOfSend(): Hook[] {
    return [...this.hookSet.chainOf('send'), ...this.hookSet.chainOf('deliver')];
  }

  private remainingOf(message: Message): Hook[] {
    const skip = message.hooksAlreadyRun();
    return this.hookSet
      .chainOf('deliver')
      .filter((hook) => !skip.some((name) => name.equals(hook.name)));
  }

  private hasMatchingCommand(chain: Hook[], message: HookSubject): boolean {
    return chain.some((hook) => hook.command().isSome() && hook.matches(message));
  }

  private passageOf(state: GateState): Passage {
    return {
      outcome: state.outcome(),
      body: state.bodyLeft(),
      trust: state.trust(),
      senderBody: Maybe.none(),
      rewritten: state.isRewritten(),
    };
  }

  private async run(
    chain: Hook[],
    message: GatedMessage,
    counts: RateCounts,
    start: GateState,
  ): Promise<GateState> {
    let state = start;
    for (const hook of chain) {
      if (state.isOver()) {
        break;
      }
      const verdict = await this.verdictOf(hook, message, counts, state);
      if (verdict.decision === 'fail') {
        const { cause, onFailure } = verdict;
        this.auditEvents.failed({ hook: hook.name, cause, onFailure });
      }
      state = state.fold(hook, verdict);
    }
    return state;
  }

  // A hook decides only when its filters match the message, and a built-in one when its rate does.
  private async verdictOf(
    hook: Hook,
    message: GatedMessage,
    counts: RateCounts,
    state: GateState,
  ): Promise<Verdict> {
    if (!hook.matches(message)) {
      return allow;
    }
    return hook.command().fold(
      async () => (this.isRateReached(hook, counts) ? hook.verdict() : allow),
      async (command) => {
        const report = await this.commandHooks.run({
          hook: { name: hook.name, point: hook.point, ...command },
          message: { ...message, body: state.bodyLeft(), trust: state.trust() },
        });
        return hook.judge(report);
      },
    );
  }

  private isRateReached(hook: Hook, counts: RateCounts): boolean {
    return hook.rate().fold(
      () => true,
      (rate) => {
        const count = counts.get(hook.name.value);
        // Stryker disable all: unreachable, since prepare counts every rate hook whose filters match, the only ones that reach here
        if (count === undefined) {
          throw new Error(`The hook ${hook.name.value} ran without the count of its rate.`);
        }
        // Stryker restore all
        return rate.isReachedBy(count);
      },
    );
  }

  private async count(
    chain: Hook[],
    message: HookSubject,
    stored: Maybe<Date>,
  ): Promise<RateCounts> {
    const counts = new Map<string, number>();
    for (const hook of chain) {
      if (hook.matches(message)) {
        await hook.rate().fold(
          async () => {},
          async (rate) => {
            counts.set(hook.name.value, await this.countWithin(message, rate, stored));
          },
        );
      }
    }
    return counts;
  }

  // The messages and the refusal records between the pair, never the message being judged: a
  // send's is not stored yet, and a release's is taken out of the count (ADR 0025).
  private async countWithin(
    { from, to }: HookSubject,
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
