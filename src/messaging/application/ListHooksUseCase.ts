import type { HookDto } from '@/messaging/application/HookDto';
import type { HookListDto } from '@/messaging/application/HookListDto';
import type { Hook } from '@/messaging/domain/value-objects/Hook';
import type { HookSet } from '@/messaging/domain/value-objects/HookSet';

// A key without a value is absent from the primitives already, so only the names change.
// shortcut: a command hook's run, timeout_ms and on_failure are not listed; #195 adds them with
// the first reader that loads one.
const toHookDto = (hook: Hook): HookDto => {
  const { run, timeoutMs, onFailure, tellSender, isDefault, ...listed } = hook.toPrimitives();
  return { ...listed, tell_sender: tellSender, default: isDefault };
};

// The hooks the daemon runs, as the operator reviews them (ADR 0025): loaded once at startup,
// so no store is read.
export class ListHooksUseCase {
  constructor(private readonly hookSet: HookSet) {}

  execute(): HookListDto {
    return {
      hooks: [...this.hookSet.chainOf('send'), ...this.hookSet.chainOf('deliver')].map(toHookDto),
    };
  }
}
