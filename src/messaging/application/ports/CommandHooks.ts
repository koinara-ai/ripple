import type { GatedMessage } from '@/messaging/domain/entities/Message';
import type { HookPoint } from '@/messaging/domain/value-objects/Hook';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import type { HookReport } from '@/messaging/domain/value-objects/HookReport';

export type CommandHookRun = {
  hook: { name: HookName; point: HookPoint; run: readonly string[]; timeoutMs: number };
  message: GatedMessage;
};

// Runs one command hook on one message and resolves with what happened (ADR 0025, "Who judges").
// It never rejects: a hook that cannot start, times out or passes a cap is in the report, and the
// domain judges it.
export interface CommandHooks {
  run(command: CommandHookRun): Promise<HookReport>;
}
