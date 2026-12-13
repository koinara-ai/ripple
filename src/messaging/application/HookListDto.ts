import type { HookDto } from './HookDto';

// The hooks a daemon runs: the send chain, then the deliver chain, each in chain order.
export type HookListDto = { hooks: HookDto[] };
