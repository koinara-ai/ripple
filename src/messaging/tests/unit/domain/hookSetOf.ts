import { HookSet, type HookTable } from '@/messaging/domain/value-objects/HookSet';

// The hook set of valid tables, as a file declares them; a test that gives invalid ones fails.
export const hookSetOf = (tables: HookTable[]): HookSet => {
  const creation = HookSet.create(tables);
  if ('refusals' in creation) {
    throw new Error(creation.refusals.map((refusal) => refusal.message).join('\n'));
  }
  return creation.hookSet;
};
