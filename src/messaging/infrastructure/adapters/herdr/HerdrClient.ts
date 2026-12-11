import type { HerdrHint } from './HerdrHints';

// Herdr's effective agent status for a pane: `done` means idle and not yet seen.
export type HerdrStatus = 'idle' | 'working' | 'blocked' | 'done' | 'unknown';

// What the notifier needs from Herdr's socket API (ADR 0022): a pane's status, and typing a prompt.
export interface HerdrClient {
  status(hint: HerdrHint): Promise<HerdrStatus>;
  prompt(hint: HerdrHint, text: string): Promise<void>;
  // Reports the pane's status changes until the returned function is called.
  watch(hint: HerdrHint, onStatus: (status: HerdrStatus) => void): () => void;
}
