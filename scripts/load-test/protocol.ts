// What the load test's orchestrator and its client processes say to each other: one JSON object
// per line, commands on the worker's stdin and events on its stdout.

export type Era = 'modern' | 'legacy';

export type SendKind = 'note' | 'question' | 'result';

export type AgentPlan = {
  name: string;
  token: string;
  era: Era;
  listen: boolean;
  // Sessions of the agent that wait at once; after the first they alternate with the other era.
  sessions: number;
  waitTimeout: number;
  // Steady sending: `rate` messages per second, to a random target, kinds in turn.
  rate: number;
  targets: string[];
  kinds: SendKind[];
  bodySize: number;
  // Reactions to news: answer every question, reply with a result to every note.
  answerQuestions: boolean;
  resultForNotes: boolean;
  // Read some batches with `read` instead of taking them all with `wait`.
  readShare: number;
  // Seconds before the agent's first wait, while its news piles up.
  waitDelaySeconds: number;
};

export type WorkerPlan = { url: string; agents: AgentPlan[] };

export type Command =
  | { command: 'start-waiting' }
  | { command: 'start-sending' }
  | { command: 'stop-sending' }
  | { command: 'cancel-waits'; minMilliseconds: number; maxMilliseconds: number }
  | { command: 'keep-waits' }
  | {
      command: 'burst';
      from: string;
      to: string[];
      kind: SendKind;
      bodySize: number;
      round: number;
    }
  | { command: 'peek' }
  | { command: 'retry-storm'; rounds: number; copies: number; conflictEvery: number }
  | { command: 'listen-flood'; agent: string; count: number }
  | { command: 'end-waits' }
  | { command: 'settle-waits' }
  | { command: 'mark'; label: string }
  | { command: 'report' };

// How a wait ended when it returned no message: empty at its timeout, cancelled by its client,
// failed in transport, or refused with a code.
export type WaitEnd =
  | { agent: string; at: number; outcome: 'empty' | 'aborted' | 'failed' }
  | { agent: string; at: number; outcome: 'refused'; code: string };

export type RetryKey = {
  key: string;
  stored: number;
  replays: number;
  ids: string[];
  errors: Record<string, number>;
};

export type Batches = {
  maxCharacters: number;
  maxMessages: number;
  overBudget: number;
  emptyWithUnread: number;
  unreadLeftMax: number;
};

// A completed call: when it ended, in milliseconds since the epoch, and how long it took.
export type CallSample = { at: number; milliseconds: number };

export type WorkerReport = {
  calls: Record<string, CallSample[]>;
  errors: Record<string, number>;
  // From the start of a send until the recipient's wait or read returned the message.
  delivery: number[];
  answerRoundTrip: number[];
  sent: string[];
  delivered: string[];
  waitEnds: WaitEnd[];
  stuckWaits: number;
  batches: Batches;
  retries: RetryKey[];
  connectMilliseconds: number[];
  cpuMilliseconds: number;
};

export type WorkerEvent =
  | { type: 'ready'; connected: number; failed: Record<string, number> }
  | { type: 'waiting' }
  | { type: 'sending' }
  | { type: 'quiet' }
  | { type: 'ok' }
  | { type: 'ending' }
  | { type: 'settled' }
  | {
      type: 'burst-sent';
      round: number;
      ids: string[];
      at: number;
      sendMilliseconds: number;
      errors: Record<string, number>;
    }
  | { type: 'round-done'; round: number; makespanMilliseconds: number; results: number }
  | { type: 'peeked'; delivered: Record<string, string[]>; errors: Record<string, number> }
  | { type: 'listen-flooded'; opened: number; refused: number; errors: Record<string, number> }
  | { type: 'retries-done' }
  | { type: 'marked'; label: string; at: number; delivery: number; waitEnds: number }
  | { type: 'report'; report: WorkerReport }
  | { type: 'log'; text: string };

export const budgetCharacters = 50_000;

// A body carries its send time, so the recipient measures its delivery in another process.
// Its header, `load t0=` and a time in milliseconds of 13 digits and 3 decimals, takes 26
// characters, and at least one character follows it.
export const shortestLoadBody = 27;

export const loadBody = (sentAt: number, size: number): string => {
  const head = `load t0=${sentAt.toFixed(3)} `;
  return head + 'x'.repeat(Math.max(1, size - head.length));
};

export const sentAtOf = (body: string): number | undefined => {
  const match = /^load t0=(\d+\.\d+) /.exec(body);
  return match ? Number(match[1]) : undefined;
};

export const now = (): number => performance.timeOrigin + performance.now();
