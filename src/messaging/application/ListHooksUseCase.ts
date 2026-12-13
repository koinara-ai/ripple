import type { HookDto } from '@/messaging/application/HookDto';
import type { HookListDto } from '@/messaging/application/HookListDto';
import type { Hook } from '@/messaging/domain/value-objects/Hook';
import type { HookSet } from '@/messaging/domain/value-objects/HookSet';

// A key without a value is absent from the primitives already, so only the names change. A
// command hook always has a timeout, and a gate's an on_failure, their defaults when the file gives
// none, so they are listed together, where the file writes them: after run. An audit hook has no
// on_failure (ADR 0025).
const toHookDto = (hook: Hook): HookDto => {
  const { run, timeoutMs, onFailure, tellSender, isDefault, ...listed } = hook.toPrimitives();
  const command =
    // Stryker disable next-line ConditionalExpression,LogicalOperator: tsc rejects it, each check narrows a key HookDto takes only defined
    run === undefined || timeoutMs === undefined
      ? {}
      : {
          run,
          timeout_ms: timeoutMs,
          ...(onFailure === undefined ? {} : { on_failure: onFailure }),
        };
  return { ...listed, ...command, tell_sender: tellSender, default: isDefault };
};

// The hooks the daemon runs, as the operator reviews them (ADR 0025): loaded once at startup,
// so no store is read.
export class ListHooksUseCase {
  constructor(private readonly hookSet: HookSet) {}

  execute(): HookListDto {
    return {
      hooks: [
        ...this.hookSet.chainOf('send'),
        ...this.hookSet.chainOf('deliver'),
        ...this.hookSet.auditHooks(),
      ].map(toHookDto),
    };
  }
}
