import {
  type Batches,
  budgetCharacters,
  type CallSample,
  now,
  type RetryKey,
  type WaitEnd,
  type WorkerReport,
} from './protocol';

// What one client process measured: every call, refusal and failure, every message it sent and
// every delivery, and the batches it was handed. The agents of the process share one recorder.

export class Recorder {
  private readonly calls: Record<string, CallSample[]> = {};
  private readonly errors: Record<string, number> = {};
  private readonly delivery: number[] = [];
  private readonly answerRoundTrip: number[] = [];
  private readonly sent: string[] = [];
  private readonly delivered: string[] = [];
  private readonly waitEnds: WaitEnd[] = [];
  private readonly retries: RetryKey[] = [];
  private readonly connectMilliseconds: number[] = [];
  private stuckWaits = 0;
  private readonly batches: Batches = {
    maxCharacters: 0,
    maxMessages: 0,
    overBudget: 0,
    emptyWithUnread: 0,
    unreadLeftMax: 0,
  };

  recordCall(tool: string, milliseconds: number) {
    const samples = this.calls[tool] ?? [];
    samples.push({ at: now(), milliseconds });
    this.calls[tool] = samples;
  }

  recordError(key: string) {
    this.errors[key] = (this.errors[key] ?? 0) + 1;
  }

  recordConnect(milliseconds: number) {
    this.connectMilliseconds.push(milliseconds);
  }

  recordSent(id: string) {
    this.sent.push(id);
  }

  recordDelivered(id: string) {
    this.delivered.push(id);
  }

  recordDelivery(milliseconds: number) {
    this.delivery.push(milliseconds);
  }

  recordAnswerRoundTrip(milliseconds: number) {
    this.answerRoundTrip.push(milliseconds);
  }

  recordWaitEnd(end: WaitEnd) {
    this.waitEnds.push(end);
  }

  recordStuckWait() {
    this.stuckWaits += 1;
  }

  recordRetry(retry: RetryKey) {
    this.retries.push(retry);
  }

  // A batch a wait or a read returned: an empty one while messages are unread is a defect, and so
  // is one over the 50,000-character budget.
  recordBatchTaken(messages: number, unreadLeft: number, characters: number) {
    const batches = this.batches;
    if (messages === 0) {
      if (unreadLeft > 0) {
        batches.emptyWithUnread += 1;
      }
      return;
    }
    batches.maxCharacters = Math.max(batches.maxCharacters, characters);
    batches.maxMessages = Math.max(batches.maxMessages, messages);
    batches.unreadLeftMax = Math.max(batches.unreadLeftMax, unreadLeft);
    if (characters > budgetCharacters) {
      batches.overBudget += 1;
    }
  }

  // How far the delivery and wait-end records have grown, so a phase can later be cut out of them.
  marks() {
    return { delivery: this.delivery.length, waitEnds: this.waitEnds.length };
  }

  report(cpuMilliseconds: number): WorkerReport {
    return structuredClone({
      calls: this.calls,
      errors: this.errors,
      delivery: this.delivery,
      answerRoundTrip: this.answerRoundTrip,
      sent: this.sent,
      delivered: this.delivered,
      waitEnds: this.waitEnds,
      stuckWaits: this.stuckWaits,
      batches: this.batches,
      retries: this.retries,
      connectMilliseconds: this.connectMilliseconds,
      cpuMilliseconds,
    });
  }
}
