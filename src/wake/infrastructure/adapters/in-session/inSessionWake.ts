import type { WakeKind } from '@/wake/infrastructure/WakeKind';
import { InSessionNotifier } from './InSessionNotifier';

// Waking through a wake path inside the session (ADR 0044), such as an OMP extension or a Claude
// Code hook: the path holds a news request through the `news` tool with its agent's token, so no
// harness entry needs anything more.
export const inSessionWake: WakeKind = {
  additionsFor: () => ({ headersFromEnvironment: {}, keys: {} }),
  bind: (countNews) => new InSessionNotifier(countNews),
};
