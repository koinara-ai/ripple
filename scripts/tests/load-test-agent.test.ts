import { describe, expect, it } from 'bun:test';
import {
  type CallOutcome,
  cancelledByItsSignal,
  FanOutRounds,
  idsIn,
  isStuckWait,
  nextWait,
  QuestionClock,
  reactionsTo,
  refusalCode,
  storedSendIds,
} from '../load-test/agent-rules';
import { describeFailure } from '../load-test/load-agent';

const ok = (value: Record<string, unknown>): CallOutcome => ({ kind: 'ok', value, text: '' });
const failed: CallOutcome = { kind: 'failed', reason: 'TypeError: ECONNRESET' };

describe('A load agent', () => {
  it('counts a wait as stuck past its timeout plus 10 seconds', () => {
    const stuck = isStuckWait(60_001, 50);

    expect(stuck).toBe(true);
  });
  it('does not count a wait as stuck at exactly its timeout plus 10 seconds', () => {
    const stuck = isStuckWait(60_000, 50);

    expect(stuck).toBe(false);
  });
  it('backs off after a failed wait, longer each time', () => {
    const first = nextWait(0, failed);

    const second = nextWait(first.failures, failed);

    expect([first, second]).toEqual([
      { failures: 1, givesUp: false, backOffMilliseconds: 200 },
      { failures: 2, givesUp: false, backOffMilliseconds: 400 },
    ]);
  });
  it('gives up after eight failed waits in a row, without backing off again', () => {
    let step = nextWait(0, failed);

    for (let wait = 1; wait < 8; wait += 1) {
      step = nextWait(step.failures, failed);
    }

    expect(step).toEqual({ failures: 8, givesUp: true, backOffMilliseconds: 0 });
  });
  it('starts counting the failures again after a wait that returns', () => {
    const step = nextWait(7, ok({ messages: [] }));

    expect(step).toEqual({ failures: 0, givesUp: false, backOffMilliseconds: 0 });
  });
  it('gives up at once when its token is refused, without backing off', () => {
    const step = nextWait(0, { kind: 'refused', code: 'token_invalid' });

    expect(step).toEqual({ failures: 0, givesUp: true, backOffMilliseconds: 0 });
  });
  it('does not count a cancelled wait as a failure', () => {
    const step = nextWait(3, { kind: 'aborted' });

    expect(step).toEqual({ failures: 0, givesUp: false, backOffMilliseconds: 0 });
  });
  it('gives up after eight refused waits in a row', () => {
    const refused: CallOutcome = { kind: 'refused', code: 'internal_error' };
    let step = nextWait(0, refused);

    for (let wait = 1; wait < 8; wait += 1) {
      step = nextWait(step.failures, refused);
    }

    expect(step).toEqual({ failures: 8, givesUp: true, backOffMilliseconds: 0 });
  });
  it('backs off after another refusal and keeps waiting', () => {
    const step = nextWait(0, { kind: 'refused', code: 'invalid_argument' });

    expect(step).toEqual({ failures: 1, givesUp: false, backOffMilliseconds: 200 });
  });
  it('records a retry’s stored send and not its replays', () => {
    const outcomes = [
      ok({ id: 'msg_a', replay: false }),
      ok({ id: 'msg_a', replay: true }),
      { kind: 'refused' as const, code: 'idempotency_key_conflict' },
    ];

    const ids = storedSendIds(outcomes);

    expect(ids).toEqual(['msg_a']);
  });
});

describe('A load agent’s answer clock', () => {
  it("measures an answer's round trip from its question's send", () => {
    const clock = new QuestionClock();
    clock.asked('msg_q', 1_000);

    const roundTrip = clock.answered({ kind: 'answer', reply_to: 'msg_q' }, 1_250);

    expect(roundTrip).toBe(250);
  });
  it('measures each question once', () => {
    const clock = new QuestionClock();
    clock.asked('msg_q', 1_000);
    clock.answered({ kind: 'answer', reply_to: 'msg_q' }, 1_250);

    const again = clock.answered({ kind: 'answer', reply_to: 'msg_q' }, 1_300);

    expect(again).toBeUndefined();
  });
  it('measures no round trip for a result or for a question it did not ask', () => {
    const clock = new QuestionClock();
    clock.asked('msg_q', 1_000);

    const roundTrips = [
      clock.answered({ kind: 'result', reply_to: 'msg_q' }, 1_250),
      clock.answered({ kind: 'answer', reply_to: 'msg_other' }, 1_250),
      clock.answered({ kind: 'answer' }, 1_250),
    ];

    expect(roundTrips).toEqual([undefined, undefined, undefined]);
  });
});

describe('A fan-out’s rounds', () => {
  it('finishes a fan-out round once every note has its result', () => {
    const rounds = new FanOutRounds();
    rounds.start(1, 1_000);
    rounds.sent(1, 'msg_a');
    rounds.sent(1, 'msg_b');
    rounds.sendsDone(1, 1_100);
    const afterOne = rounds.result('msg_a', 1_200);

    const afterBoth = rounds.result('msg_b', 1_400);

    expect([afterOne, afterBoth]).toEqual([
      [],
      [{ round: 1, makespanMilliseconds: 400, results: 2 }],
    ]);
  });
  it('finishes each round once', () => {
    const rounds = new FanOutRounds();
    rounds.start(1, 1_000);
    rounds.sent(1, 'msg_a');
    rounds.sendsDone(1, 1_100);
    rounds.result('msg_a', 1_200);

    const again = [rounds.result('msg_a', 1_300), rounds.sendsDone(1, 1_300)];

    expect(again).toEqual([[], []]);
  });
  it('finishes a round whose sends all failed, with no results', () => {
    const rounds = new FanOutRounds();
    rounds.start(1, 1_000);

    const finished = rounds.sendsDone(1, 1_050);

    expect(finished).toEqual([{ round: 1, makespanMilliseconds: 50, results: 0 }]);
  });
  it('finishes no round before its sends are done', () => {
    const rounds = new FanOutRounds();
    rounds.start(1, 1_000);
    rounds.sent(1, 'msg_a');
    const beforeSendsDone = rounds.result('msg_a', 1_050);

    const once = rounds.sendsDone(1, 1_100);

    expect([beforeSendsDone, once]).toEqual([
      [],
      [{ round: 1, makespanMilliseconds: 100, results: 1 }],
    ]);
  });
});

describe('A load agent’s calls', () => {
  it("reads a refusal's code from the tool's error", () => {
    const code = refusalCode('{"error":{"code":"recipient_removed","message":"gone"}}');

    expect(code).toBe('recipient_removed');
  });
  it('calls a refusal it cannot read unparsed_refusal', () => {
    const codes = [refusalCode('Internal error'), refusalCode('{"error":{}}'), refusalCode('{}')];

    expect(codes).toEqual(['unparsed_refusal', 'unparsed_refusal', 'unparsed_refusal']);
  });
  it('counts a wait as cancelled only when its own signal aborted it', () => {
    const own = new AbortController();
    own.abort();
    const abort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });

    const verdicts = [
      cancelledByItsSignal(abort, own.signal),
      cancelledByItsSignal(abort, new AbortController().signal),
      cancelledByItsSignal(abort, undefined),
      cancelledByItsSignal(new TypeError('ECONNRESET'), own.signal),
    ];

    expect(verdicts).toEqual([true, false, false, false]);
  });
  it('finds the ids a peek returned, none when it failed', () => {
    const peeked: CallOutcome = {
      kind: 'ok',
      value: { messages: [{ id: 'msg_a' }, { id: 'msg_b' }], unread_left: 0 },
      text: '',
    };

    const ids = [idsIn(peeked), idsIn(failed), idsIn({ kind: 'aborted' })];

    expect(ids).toEqual([['msg_a', 'msg_b'], [], []]);
  });
  it("cuts a failure's key to 120 characters", () => {
    const key = describeFailure(new Error('x'.repeat(300)));

    expect(key).toHaveLength(120);
  });
});

describe('A load agent’s reactions', () => {
  const taken = [
    { id: 'msg_q', kind: 'question' },
    { id: 'msg_n', kind: 'note' },
    { id: 'msg_r', kind: 'result' },
  ];

  it('answers a question and acknowledges a note', () => {
    const reactions = reactionsTo(taken, { answerQuestions: true, resultForNotes: false }, true);

    expect(reactions).toEqual({
      replies: [{ message: 'msg_q', kind: 'answer' }],
      acknowledge: ['msg_n', 'msg_r'],
    });
  });
  it('replies with a result to each note of a fan-out', () => {
    const reactions = reactionsTo(taken, { answerQuestions: false, resultForNotes: true }, true);

    expect(reactions).toEqual({
      replies: [{ message: 'msg_n', kind: 'result' }],
      acknowledge: ['msg_q', 'msg_r'],
    });
  });
  it('only acknowledges once quiet', () => {
    const reactions = reactionsTo(taken, { answerQuestions: true, resultForNotes: true }, false);

    expect(reactions).toEqual({ replies: [], acknowledge: ['msg_q', 'msg_n', 'msg_r'] });
  });
});
