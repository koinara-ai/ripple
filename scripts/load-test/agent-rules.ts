// The rules one load agent measures by: when a wait is stuck, when it gives up waiting, how long
// an answer took, when a fan-out round is finished, and which retried sends were stored. Pure, so
// that the figures they give are tested (scripts/tests/load-test-agent.test.ts).

export type CallOutcome =
  | { kind: 'ok'; value: Record<string, unknown>; text: string }
  | { kind: 'refused'; code: string }
  | { kind: 'failed'; reason: string }
  | { kind: 'aborted' };

// A wait is stuck when it outlived its own timeout by more than 10 seconds.
export const isStuckWait = (milliseconds: number, waitTimeoutSeconds: number) =>
  milliseconds > (waitTimeoutSeconds + 10) * 1000;

// A refused token is not a failure to retry: the agent gives up at once.
const tokenRefused = (outcome: CallOutcome) =>
  outcome.kind === 'refused' && outcome.code === 'token_invalid';

const isFailure = (outcome: CallOutcome) =>
  outcome.kind === 'failed' || (outcome.kind === 'refused' && !tokenRefused(outcome));

// What a wait loop does after a wait: count the failures in a row (a wait that returns resets
// them), give up after eight or at once on a refused token, and otherwise back off 100 ms times
// two to the failures, at most 5 s. Giving up comes first, so a dead agent does not sleep.
export const nextWait = (failures: number, outcome: CallOutcome) => {
  const counted = isFailure(outcome) ? failures + 1 : 0;
  const givesUp = counted >= 8 || tokenRefused(outcome);
  return {
    failures: counted,
    givesUp,
    backOffMilliseconds: givesUp || counted === 0 ? 0 : Math.min(5_000, 100 * 2 ** counted),
  };
};

// The questions an agent asked, until their answers arrive.
export class QuestionClock {
  private readonly askedAt = new Map<string, number>();

  asked(id: string, at: number) {
    this.askedAt.set(id, at);
  }

  // The round trip of an answer, from its question's send; once per question.
  answered(message: { kind: string; reply_to?: string }, at: number): number | undefined {
    const asked = message.reply_to === undefined ? undefined : this.askedAt.get(message.reply_to);
    if (message.kind !== 'answer' || asked === undefined || message.reply_to === undefined) {
      return undefined;
    }
    this.askedAt.delete(message.reply_to);
    return at - asked;
  }
}

export type FinishedRound = { round: number; makespanMilliseconds: number; results: number };

type RoundProgress = { started: number; notes: Set<string>; sendsDone: boolean };

// The rounds of a fan-out: a round is finished once all its notes are sent and each has its
// result. The round is known before its first send, so a result that comes back before the last
// send returns still counts.
export class FanOutRounds {
  private readonly rounds = new Map<number, RoundProgress>();
  private readonly notesWithResults = new Set<string>();

  start(round: number, at: number) {
    this.rounds.set(round, { started: at, notes: new Set(), sendsDone: false });
  }

  sent(round: number, note: string) {
    this.rounds.get(round)?.notes.add(note);
  }

  sendsDone(round: number, at: number): FinishedRound[] {
    const progress = this.rounds.get(round);
    if (progress !== undefined) {
      progress.sendsDone = true;
    }
    return this.finished(at);
  }

  result(note: string, at: number): FinishedRound[] {
    this.notesWithResults.add(note);
    return this.finished(at);
  }

  private finished(at: number): FinishedRound[] {
    const finished: FinishedRound[] = [];
    for (const [round, progress] of this.rounds) {
      const answered = [...progress.notes].filter((note) => this.notesWithResults.has(note));
      if (progress.sendsDone && answered.length === progress.notes.size) {
        this.rounds.delete(round);
        finished.push({
          round,
          makespanMilliseconds: at - progress.started,
          results: answered.length,
        });
      }
    }
    return finished;
  }
}

// The ids a retried send stored: a replay returns the id stored before, and is not a new send.
export const storedSendIds = (outcomes: CallOutcome[]) =>
  outcomes.flatMap((outcome) =>
    outcome.kind === 'ok' && outcome.value.replay !== true ? [String(outcome.value.id)] : [],
  );

// A refusal's code, from the tool's error result; one it cannot read is unparsed_refusal.
export const refusalCode = (text: string): string => {
  try {
    const parsed = JSON.parse(text) as { error?: { code?: string } };
    return parsed.error?.code ?? 'unparsed_refusal';
  } catch {
    return 'unparsed_refusal';
  }
};

// A call ended by an abort counts as cancelled only when its own signal aborted it; any other
// abort is a transport failure.
export const cancelledByItsSignal = (error: unknown, signal: AbortSignal | undefined) =>
  signal?.aborted === true &&
  error instanceof Error &&
  (error.name === 'AbortError' || /abort/i.test(error.message));

// The ids of the messages a wait, a read or a peek returned; none when the call failed.
export const idsIn = (outcome: CallOutcome): string[] =>
  outcome.kind === 'ok'
    ? ((outcome.value as { messages?: { id: string }[] }).messages ?? []).map(
        (message) => message.id,
      )
    : [];

type Received = { id: string; kind: string };

// What an agent does with the messages it took: answer the questions and reply with a result to
// the notes when its plan says so, and acknowledge the rest in one call. Once it stops reacting,
// at the end of a run, it only acknowledges.
export const reactionsTo = (
  messages: Received[],
  plan: { answerQuestions: boolean; resultForNotes: boolean },
  reacting: boolean,
) => {
  const replies: { message: string; kind: 'answer' | 'result' }[] = [];
  const acknowledge: string[] = [];
  for (const message of messages) {
    const kind = !reacting
      ? undefined
      : message.kind === 'question' && plan.answerQuestions
        ? 'answer'
        : message.kind === 'note' && plan.resultForNotes
          ? 'result'
          : undefined;
    if (kind === undefined) {
      acknowledge.push(message.id);
    } else {
      replies.push({ message: message.id, kind });
    }
  }
  return { replies, acknowledge };
};
