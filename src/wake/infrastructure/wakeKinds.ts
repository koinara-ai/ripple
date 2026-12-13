import type { Wake } from '@/shared/infrastructure/daemon/daemonSettings';
import { claudeCodeWake } from '@/wake/infrastructure/adapters/claude-code/claudeCodeWake';
import { herdrWake } from '@/wake/infrastructure/adapters/herdr/herdrWake';
import { inSessionWake } from '@/wake/infrastructure/adapters/in-session/inSessionWake';
import { openCodeWake } from '@/wake/infrastructure/adapters/opencode/openCodeWake';
import type { WakeKind } from '@/wake/infrastructure/WakeKind';

// The kind of each `wake` value: a value without a kind fails to compile.
export const wakeKinds: Record<Wake, WakeKind> = {
  herdr: herdrWake,
  'claude-code': claudeCodeWake,
  opencode: openCodeWake,
  'in-session': inSessionWake,
};
