import type { WakeEntries } from '@/configuration/application/ports/WakeEntries';
import type { CountNews } from '@/wake/infrastructure/CountNews';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';

// One way to wake an idle agent. Each kind lives in a folder of its own and owns everything about
// it: the headers it reads and writes, what it adds to each harness's `ripple` entry, how a
// request reports its delivery hint, and its notifier with its client and defaults.
export interface WakeKind extends WakeEntries {
  bind(countNews: CountNews): WakeRoute;
}
