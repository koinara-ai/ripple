import type { AuditEventDto } from '@/messaging/application/AuditEventDto';
import type { GatedMessage } from '@/messaging/domain/entities/Message';
import type { HookPoint } from '@/messaging/domain/value-objects/Hook';
import type { HookName } from '@/messaging/domain/value-objects/HookName';
import type { HookReport } from '@/messaging/domain/value-objects/HookReport';

// A gate's hook reads the message, its body included; an audit hook reads the event, which has no
// body (ADR 0025, "Input").
type RunHook = { name: HookName; point: HookPoint; run: readonly string[]; timeoutMs: number };
export type GateHookRun = { hook: RunHook; message: GatedMessage };
export type AuditHookRun = { hook: RunHook; event: AuditEventDto };
export type CommandHookRun = GateHookRun | AuditHookRun;

// Runs one command hook on one message or event and resolves with what happened (ADR 0025, "Who
// judges").
// It never rejects: a hook that cannot start, times out or passes a cap is in the report, and the
// domain judges it.
export interface CommandHooks {
  run(command: CommandHookRun): Promise<HookReport>;
}
