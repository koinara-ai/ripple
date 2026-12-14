import type { HerdrHint } from './HerdrHints';

// Herdr's effective agent status for a pane: `done` means idle and not yet seen.
export type HerdrStatus = 'idle' | 'working' | 'blocked' | 'done' | 'unknown';

// What a watch reports: each status change, the answer to its subscription, and its end for any
// reason other than its unwatch. The end comes at most once, never after the unwatch, and never
// before watch() has returned.
export type HerdrWatch = {
  onStatus: (status: HerdrStatus) => void;
  onSubscribed: () => void;
  onEnd: () => void;
};

// What the notifier needs from Herdr's socket API (ADR 0022): a pane's status, and typing a prompt.
export interface HerdrClient {
  status(hint: HerdrHint): Promise<HerdrStatus>;
  // `wanted` is asked once the socket is checked, right before connecting: false types nothing.
  prompt(hint: HerdrHint, text: string, wanted: () => boolean): Promise<void>;
  // Reports the pane's status changes until it is unwatched: the returned function ends the watch.
  watch(hint: HerdrHint, watch: HerdrWatch): () => void;
  // Ends every open connection; every later call fails at once.
  close(): void;
}
