import type { HookSet } from '@/messaging/domain/value-objects/HookSet';

// The lines `ripple serve` prints before it serves: the hooks of each gate, in chain order
// (ADR 0025).
export const describeHookChains = (hookSet: HookSet): string[] =>
  (
    [
      ['send', 'Send hooks', 'No send hooks.'],
      ['deliver', 'Deliver hooks', 'No deliver hooks.'],
    ] as const
  ).map(([gate, label, none]) => {
    const names = hookSet.chainOf(gate).map((hook) => hook.name.value);
    return names.length === 0 ? none : `${label}: ${names.join(', ')}.`;
  });
