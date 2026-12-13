import type { HookSet } from '@/messaging/domain/value-objects/HookSet';

// The lines `ripple serve` prints before it serves: the hooks of each gate, in chain order, and
// the audit hooks in file order when there are any (ADR 0025).
export const describeHookChains = (hookSet: HookSet): string[] => {
  const audit = hookSet.auditHooks().map((hook) => hook.name.value);
  const gates = (
    [
      ['send', 'Send hooks', 'No send hooks.'],
      ['deliver', 'Deliver hooks', 'No deliver hooks.'],
    ] as const
  ).map(([gate, label, none]) => {
    const names = hookSet.chainOf(gate).map((hook) => hook.name.value);
    return names.length === 0 ? none : `${label}: ${names.join(', ')}.`;
  });
  return audit.length === 0 ? gates : [...gates, `Audit hooks: ${audit.join(', ')}.`];
};
