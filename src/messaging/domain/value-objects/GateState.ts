import type { Trust } from '@/messaging/domain/entities/Message';
import type { Body } from '@/messaging/domain/value-objects/Body';
import type { Hook, Verdict } from '@/messaging/domain/value-objects/Hook';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import { Reason } from '@/messaging/domain/value-objects/Reason';
import { Maybe } from '@/shared/domain/Maybe';

// How a message left a gate: through, with the body the gate left, or stopped by one hook, with
// whether its sender may learn which and why, and for a hold the hooks of the gate that ran. A
// refusal by a hook that failed closed is marked, so the sender gets `hook_failed` (ADR 0025).
export type GateOutcome =
  | { verdict: 'pass'; body: Body }
  | { verdict: 'refuse'; hook: HookName; reason: Reason; tellSender: boolean; failed?: true }
  | { verdict: 'hold'; hook: HookName; reason: Reason; tellSender: boolean; hooksRun: HookName[] };

type Stop = { decision: 'refuse' | 'hold'; hook: Hook; reason: Reason; failed: boolean };

type Carried = { body: Body; trust: Maybe<Trust>; rewritten: boolean };

// One message on its way through one gate's chain (ADR 0025). Each hook's verdict folds in: an
// allow lets the next hook run, on the body it left and with the trust mark once set, an accept
// ends the chain with the message through, and the first refusal or hold ends it with the message
// stopped. A failure folds as the hook's on_failure says: closed refuses at send and holds at
// deliver, open lets the message through unchanged by that hook.
export class GateState {
  private constructor(
    private readonly carried: Carried,
    private readonly progress: 'open' | 'accepted' | Stop,
    private readonly hooksRun: readonly HookName[],
  ) {}

  static open(body: Body, trust: Maybe<Trust> = Maybe.none()): GateState {
    return new GateState({ body, trust, rewritten: false }, 'open', []);
  }

  fold(hook: Hook, verdict: Verdict): GateState {
    if (this.isOver()) {
      throw new Error(`The chain had ended when the hook ${hook.name.value} gave its verdict.`);
    }
    const hooksRun = [...this.hooksRun, hook.name];
    if (verdict.decision === 'allow') {
      return new GateState(this.allowedBy(verdict), 'open', hooksRun);
    }
    if (verdict.decision === 'accept') {
      return new GateState(this.carried, 'accepted', hooksRun);
    }
    if (verdict.decision === 'fail') {
      return new GateState(this.carried, this.failedBy(hook, verdict), hooksRun);
    }
    const stop = { decision: verdict.decision, hook, reason: verdict.reason, failed: false };
    return new GateState(this.carried, stop, hooksRun);
  }

  // The hooks of this gate that gave a verdict, in order.
  ran(): HookName[] {
    return [...this.hooksRun];
  }

  isOver(): boolean {
    return this.progress !== 'open';
  }

  // The body as the hooks that ran left it, a stopped message's included.
  bodyLeft(): Body {
    return this.carried.body;
  }

  trust(): Maybe<Trust> {
    return this.carried.trust;
  }

  // A hook of this gate handed back a body other than the one it was given.
  isRewritten(): boolean {
    return this.carried.rewritten;
  }

  // The next gate takes the message as this one let it through, and runs its own chain whole.
  nextGate(): GateState {
    if (this.outcome().verdict !== 'pass') {
      throw new Error('A message a gate stopped reaches no later gate.');
    }
    return GateState.open(this.carried.body, this.carried.trust);
  }

  outcome(): GateOutcome {
    const { progress } = this;
    if (progress === 'open' || progress === 'accepted') {
      return { verdict: 'pass', body: this.carried.body };
    }
    const stop = {
      hook: progress.hook.name,
      reason: progress.reason,
      tellSender: progress.hook.tellSender,
    };
    if (progress.decision === 'hold') {
      return { verdict: 'hold', ...stop, hooksRun: [...this.hooksRun] };
    }
    return progress.failed
      ? { verdict: 'refuse', ...stop, failed: true }
      : { verdict: 'refuse', ...stop };
  }

  private allowedBy({ body, trust }: { body?: Body; trust?: Trust }): Carried {
    const current = this.carried;
    const rewritten = body !== undefined && body.value !== current.body.value;
    return {
      body: body ?? current.body,
      trust: trust === undefined ? current.trust : Maybe.some(trust),
      rewritten: current.rewritten || rewritten,
    };
  }

  private failedBy(
    hook: Hook,
    { cause, onFailure }: { cause: string; onFailure: 'closed' | 'open' },
  ): 'open' | Stop {
    if (onFailure === 'open') {
      return 'open';
    }
    const reason = Reason.parse(`The hook ${hook.name.value} failed: ${cause}.`).getOrThrow();
    // Stryker disable next-line StringLiteral: a stop is a hold by name and a refusal otherwise, so the outcome never reads 'refuse'
    const decision = hook.point === 'send' ? 'refuse' : 'hold';
    return { decision, hook, reason, failed: true };
  }
}
