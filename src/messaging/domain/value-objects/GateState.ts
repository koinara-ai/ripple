import type { Body } from '@/messaging/domain/value-objects/Body';
import type { Hook, Verdict } from '@/messaging/domain/value-objects/Hook';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import type { Reason } from '@/messaging/domain/value-objects/Reason';

// How a message left a gate: through, with the body the gate left, or stopped by one hook, with
// whether its sender may learn which and why, and for a hold the hooks of the gate that ran.
export type GateOutcome =
  | { verdict: 'pass'; body: Body }
  | { verdict: 'refuse'; hook: HookName; reason: Reason; tellSender: boolean }
  | { verdict: 'hold'; hook: HookName; reason: Reason; tellSender: boolean; hooksRun: HookName[] };

type Stop = { decision: 'refuse' | 'hold'; hook: Hook; reason: Reason };

// One message on its way through one gate's chain (ADR 0025). Each hook's verdict folds in: an
// allow lets the next hook run, an accept ends the chain with the message through, and the first
// refusal or hold ends it with the message stopped.
export class GateState {
  private constructor(
    private readonly body: Body,
    private readonly progress: 'open' | 'accepted' | Stop,
    private readonly hooksRun: readonly HookName[],
  ) {}

  static open(body: Body): GateState {
    return new GateState(body, 'open', []);
  }

  fold(hook: Hook, verdict: Verdict): GateState {
    if (this.isOver()) {
      throw new Error(`The chain had ended when the hook ${hook.name.value} gave its verdict.`);
    }
    const hooksRun = [...this.hooksRun, hook.name];
    if (verdict.decision === 'allow') {
      return new GateState(this.body, 'open', hooksRun);
    }
    if (verdict.decision === 'accept') {
      return new GateState(this.body, 'accepted', hooksRun);
    }
    return new GateState(
      this.body,
      { decision: verdict.decision, hook, reason: verdict.reason },
      hooksRun,
    );
  }

  // The hooks of this gate that gave a verdict, in order.
  ran(): HookName[] {
    return [...this.hooksRun];
  }

  isOver(): boolean {
    return this.progress !== 'open';
  }

  // The next gate takes the message as this one let it through, and runs its own chain whole.
  nextGate(): GateState {
    if (this.outcome().verdict !== 'pass') {
      throw new Error('A message a gate stopped reaches no later gate.');
    }
    return GateState.open(this.body);
  }

  outcome(): GateOutcome {
    const { progress } = this;
    if (progress === 'open' || progress === 'accepted') {
      return { verdict: 'pass', body: this.body };
    }
    const stop = {
      hook: progress.hook.name,
      reason: progress.reason,
      tellSender: progress.hook.tellSender,
    };
    return progress.decision === 'refuse'
      ? { verdict: 'refuse', ...stop }
      : { verdict: 'hold', ...stop, hooksRun: [...this.hooksRun] };
  }
}
