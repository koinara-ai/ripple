import type { Failure, HookPoint } from '@/messaging/domain/value-objects/Hook';
import type { KindName } from '@/messaging/domain/value-objects/Kind';
import type { RatePrimitives } from '@/messaging/domain/value-objects/Rate';

// One hook a daemon runs, each key only when it has a value but tell_sender and default
// (overview, Operator API).
export type HookDto = {
  name: string;
  on: HookPoint;
  from?: string;
  to?: string;
  kind?: KindName;
  decide?: 'accept' | 'refuse' | 'hold';
  reason?: string;
  rate?: RatePrimitives;
  run?: readonly string[];
  timeout_ms?: number;
  on_failure?: Failure;
  tell_sender: boolean;
  default: boolean;
};
