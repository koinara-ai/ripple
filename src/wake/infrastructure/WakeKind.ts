import type { WakeEntries } from '@/configuration/application/ports/WakeEntries';
import type { Notifier } from '@/messaging/application/ports/Notifier';
import type { CountNews } from '@/wake/infrastructure/CountNews';

// A wake kind bound in the daemon: its notifier, the hint each authenticated MCP request reports,
// and close, which ends what it holds open before the store closes on a stop (ADR 0013).
export type WakePath = {
  notifier: Notifier;
  recordHint: (agentName: string, headers: Headers) => void;
  close: () => void;
};

// One way to wake an idle agent. Each kind lives in a folder of its own and owns everything about
// it: the headers it reads and writes, what it adds to each harness's `ripple` entry, how a
// request reports its delivery hint, and its notifier with its client and defaults.
export interface WakeKind extends WakeEntries {
  bind(countNews: CountNews): WakePath;
}
