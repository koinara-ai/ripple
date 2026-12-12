import type { Database } from 'bun:sqlite';
import { openStore } from '@/shared/infrastructure/sqlite/openStore';

// A thread of its own that opens the store when the shared gate opens, and keeps it until told to
// close, so two of them race for one fresh file the way two `ripple serve` processes do (#191).
declare const self: Worker;

export type OpenRequest = { path: string; migrations: string[]; gate: SharedArrayBuffer };
export type OpenOutcome = { opened: true } | { opened: false; reason: string };

let store: Database | undefined;

self.onmessage = (event: MessageEvent<OpenRequest | 'close'>) => {
  if (event.data === 'close') {
    store?.close();
    store = undefined;
    self.postMessage('closed');
    return;
  }
  const { path, migrations, gate } = event.data;
  const flags = new Int32Array(gate);
  Atomics.add(flags, 1, 1);
  Atomics.wait(flags, 0, 0);
  try {
    store = openStore(path, migrations);
    self.postMessage({ opened: true } satisfies OpenOutcome);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    self.postMessage({ opened: false, reason } satisfies OpenOutcome);
  }
};
