import { describe, expect, it } from 'bun:test';
import {
  type Answer,
  type Cause,
  type Checks,
  type Command,
  type Input,
  initialState,
  lines,
  type State,
  step,
  waitAfter,
} from '@/wake/infrastructure/adapters/omp/ripple';

const token = ['test', 'token', 'value'].join('-');
const env = { RIPPLE_TOKEN: token };
const ready: Checks = { idle: true, approvals: false, planReview: false };
const busy: Checks = { idle: false, approvals: false, planReview: false };
const blocked: Checks = { ...ready, planReview: true };
const two: Answer = { kind: 'news', count: { unread: 2, other: 0 } };
const pointerForTwo = '<ripple>2 new messages for coordinator. Call the ripple wait tool.</ripple>';

// Runs the inputs from a state and gives the last state and every command, in order.
const run = (inputs: Input[], from: State = initialState) =>
  inputs.reduce<{ state: State; commands: Command[] }>(
    ({ state, commands }, input) => {
      const next = step(state, input);
      return { state: next.state, commands: [...commands, ...next.commands] };
    },
    { state: from, commands: [] },
  );

const start: Input = { type: 'session_start', agent: 'main', env, now: 0 };
const named = (generation: number): Input => ({ type: 'named', generation, name: 'coordinator' });
const answer = (generation: number, given: Answer, checks = ready, now = 10): Input => ({
  type: 'answer',
  generation,
  answer: given,
  checks,
  now,
});
const failed = (generation: number, cause: Cause, now = 10): Input => ({
  type: 'failed',
  generation,
  cause,
  now,
});
const agentEnd = (checks = ready, now = 20): Input => ({ type: 'agent_end', checks, now });
const agentStart: Input = { type: 'agent_start' };
const retryDue = (now: number): Input => ({ type: 'retry_due', now });
const recheckDue = (checks: Checks, now = 30): Input => ({ type: 'recheck_due', checks, now });

const openCommand = (generation: number, askName = false): Command[] => [
  { type: 'cancel', timer: 'retry' },
  { type: 'open', generation, askName },
];
const sendTwo: Command[] = [
  { type: 'cancel', timer: 'recheck' },
  { type: 'send', text: pointerForTwo },
];
const retryIn = (ms: number): Command => ({ type: 'schedule', timer: 'retry', ms });
const recheck: Command = { type: 'schedule', timer: 'recheck', ms: 1000 };
const sends = (commands: Command[]) => commands.filter((command) => command.type === 'send');

// A main session whose first request (generation 1) has learned its name and holds.
const holding = () => run([start, named(1)]).state;
// A session that keeps a count of two while a plan review waits between turns.
const keeping = () => run([answer(1, two, blocked)], holding()).state;

describe('The OMP extension core', () => {
  it('opens a request when a main session starts', () => {
    const { commands } = run([start]);

    expect(commands).toEqual(openCommand(1, true));
  });

  it('closes the request when a turn starts', () => {
    const { state, commands } = run([agentStart], holding());

    expect(commands).toEqual([{ type: 'close', generation: 1 }]);
    expect(state.open).toBe(false);
  });

  it('ignores a closed request whose late answer brings no news', () => {
    const closed = run([agentStart], holding()).state;

    const { state, commands } = run([answer(1, { kind: 'empty' })], closed);

    expect(commands).toEqual([]);
    expect(state).toEqual(closed);
  });

  it('opens a request when a turn ends with nothing kept', () => {
    const working = run([agentStart], holding()).state;

    const { commands } = run([agentEnd()], working);

    expect(commands).toEqual(openCommand(2));
  });

  it('sends the pointer and opens nothing until the turn it starts ends', () => {
    const { commands } = run([answer(1, two)], holding());

    expect(commands).toEqual(sendTwo);
  });

  it('opens the next request when the turn a pointer started ends', () => {
    const sent = run([answer(1, two), agentStart], holding()).state;

    const { commands } = run([agentEnd()], sent);

    expect(commands).toEqual(openCommand(2));
  });

  it('opens the next request at the next end of a turn when a pointer started none', () => {
    const sent = run([answer(1, two)], holding()).state;

    const { commands } = run([agentEnd()], sent);

    expect(commands).toEqual(openCommand(2));
  });

  describe('keeps the count, sends nothing and opens nothing while the session is not ready', () => {
    const cases: [string, Checks][] = [
      ['OMP is not idle', busy],
      ['a tool approval waits', { ...ready, approvals: true }],
      ['a plan review waits', blocked],
    ];
    for (const [name, checks] of cases) {
      it(`when ${name}`, () => {
        const { state, commands } = run([answer(1, two, checks)], holding());

        expect(commands).toEqual([recheck]);
        expect(state.kept).toEqual({ unread: 2, other: 0 });
      });
    }
  });

  it('sends a kept count once at the next ready end of a turn', () => {
    const working = run([agentStart], keeping()).state;

    const { commands } = run([agentEnd(), agentStart, agentEnd()], working);

    expect(commands).toEqual([...sendTwo, ...openCommand(2)]);
  });

  it('keeps the count and opens nothing at an end of a turn that is not ready', () => {
    const working = run([agentStart], keeping()).state;

    const { state, commands } = run([agentEnd(blocked)], working);

    expect(commands).toEqual([recheck]);
    expect(state.kept).toEqual({ unread: 2, other: 0 });
  });

  it('opens no second request for an instant news answer while blocked', () => {
    const { commands } = run(
      [answer(1, two, blocked), agentEnd(blocked), recheckDue(blocked)],
      holding(),
    );

    expect(commands.filter((command) => command.type === 'open')).toEqual([]);
  });

  it('sends a kept count when a recheck finds the session ready', () => {
    const { commands } = run([recheckDue(ready)], keeping());

    expect(commands).toEqual(sendTwo);
  });

  it('checks nothing when a recheck falls due during a turn', () => {
    const working = run([agentStart], keeping()).state;

    const { commands } = run([recheckDue(ready)], working);

    expect(commands).toEqual([]);
  });

  it('does nothing at all when a newer request took over', () => {
    const { state, commands } = run([answer(1, { kind: 'replaced' })], holding());

    expect(commands).toEqual([]);
    expect(state.open).toBe(false);
  });

  it('asks again through the backoff after a daemon stop', () => {
    const { commands } = run([answer(1, { kind: 'stop' })], holding());

    expect(commands).toEqual([retryIn(1000)]);
  });

  it('sends nothing for zero counts and asks again through the backoff, never at once', () => {
    const { commands } = run([answer(1, { kind: 'empty' })], holding());

    expect(commands).toEqual([retryIn(1000)]);
  });

  describe('logs a refusal once with a fixed line and retries through the backoff', () => {
    const causes: Cause[] = ['token_invalid', 'wake_not_bound', 'refused'];
    for (const cause of causes) {
      it(`logs ${cause} at its first refusal`, () => {
        const { commands } = run([failed(1, cause)], holding());

        expect(commands).toEqual([{ type: 'log', line: lines.causes[cause] }, retryIn(1000)]);
      });

      it(`logs ${cause} no more while it repeats, doubling the wait`, () => {
        const refused = run([failed(1, cause), retryDue(1010)], holding()).state;

        const { commands } = run([failed(2, cause, 1020)], refused);

        expect(commands).toEqual([retryIn(2000)]);
      });
    }
  });

  it('logs each cause again when the cause changes', () => {
    const unreachable = run([failed(1, 'unreachable'), retryDue(1010)], holding()).state;

    const { commands } = run([failed(2, 'token_invalid', 1020)], unreachable);

    expect(commands).toEqual([{ type: 'log', line: lines.causes.token_invalid }, retryIn(2000)]);
  });

  it('logs once that the daemon answers again after a failure', () => {
    const unreachable = run([failed(1, 'unreachable'), retryDue(1010)], holding()).state;

    const { commands } = run([answer(2, { kind: 'empty' }, ready, 1020)], unreachable);

    expect(commands).toEqual([{ type: 'log', line: lines.recovered }, retryIn(2000)]);
  });

  it('logs the recovery for a replaced answer after a failure', () => {
    const unreachable = run([failed(1, 'unreachable'), retryDue(1010)], holding()).state;

    const { commands } = run([answer(2, { kind: 'replaced' }, ready, 1020)], unreachable);

    expect(commands).toEqual([{ type: 'log', line: lines.recovered }]);
  });

  it('waits 1, 2, 4 … up to 30 s between failures', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(waitAfter)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });

  it('schedules each retry through the timer, doubling, never faster', () => {
    const inputs = [1, 2, 3, 4, 5, 6].flatMap((generation) => [
      failed(generation, 'unreachable', generation * 100),
      retryDue(generation * 100 + 50),
    ]);

    const { commands } = run(inputs, holding());

    expect(
      commands.flatMap((command) => (command.type === 'schedule' ? [command.ms] : [])),
    ).toEqual([1000, 2000, 4000, 8000, 16000, 30000]);
  });

  it('starts the backoff again at 1 s once the turn a pointer started ended', () => {
    const failing = run(
      [failed(1, 'unreachable'), retryDue(20), failed(2, 'unreachable', 30), retryDue(40)],
      holding(),
    ).state;
    const afterNews = run(
      [answer(3, two, ready, 50), agentStart, agentEnd(ready, 55)],
      failing,
    ).state;

    const { commands } = run([failed(4, 'unreachable', 60)], afterNews);

    expect(commands).toEqual([{ type: 'log', line: lines.causes.unreachable }, retryIn(1000)]);
  });

  it('starts the backoff again at 1 s after a request that stayed open 30 s', () => {
    const reopened = run(
      [failed(1, 'unreachable'), retryDue(20), failed(2, 'unreachable', 30), retryDue(100)],
      holding(),
    ).state;

    const { commands } = run([failed(3, 'unreachable', 30_100)], reopened);

    expect(commands).toEqual([retryIn(1000)]);
  });

  it('opens nothing when a retry falls due during a turn', () => {
    const working = run([failed(1, 'unreachable'), agentStart], holding()).state;

    const { commands } = run([retryDue(1010)], working);

    expect(commands).toEqual([]);
  });

  it('opens at the end of the turn in which a retry fell due', () => {
    const fellDue = run([failed(1, 'unreachable'), agentStart, retryDue(1010)], holding()).state;

    const { commands } = run([agentEnd()], fellDue);

    expect(commands).toEqual(openCommand(2));
  });

  it('leaves the next request to a scheduled retry at the end of a turn', () => {
    const working = run([failed(1, 'token_invalid'), agentStart], holding()).state;

    const { commands } = run([agentEnd(ready, 50)], working);

    expect(commands).toEqual([]);
  });

  describe('drops the old request and opens a new one when the session changes', () => {
    for (const type of ['session_switch', 'session_branch'] as const) {
      it(`on ${type}`, () => {
        const { state, commands } = run([{ type, checks: ready, now: 5 }], holding());

        expect(commands).toEqual([{ type: 'close', generation: 1 }, ...openCommand(2)]);
        expect(state.generation).toBe(2);
      });

      it(`ignores the old request's late answers without news after ${type}`, () => {
        const changed = run([{ type, checks: ready, now: 5 }], holding()).state;

        const { state, commands } = run(
          [answer(1, { kind: 'replaced' }), answer(1, { kind: 'empty' })],
          changed,
        );

        expect(commands).toEqual([]);
        expect(state).toEqual(changed);
      });
    }

    it('opens even while a retry waits, dropping the retry timer', () => {
      const retrying = run([failed(1, 'unreachable')], holding()).state;

      const { commands } = run([{ type: 'session_switch', checks: ready, now: 20 }], retrying);

      expect(commands).toEqual(openCommand(2));
    });
  });

  it('cancels both timers and drops the count at shutdown', () => {
    const live = run([recheckDue(blocked)], keeping()).state;

    const { state, commands } = run([{ type: 'session_shutdown' }], live);

    expect(commands).toEqual([
      { type: 'cancel', timer: 'retry' },
      { type: 'cancel', timer: 'recheck' },
    ]);
    expect(state.kept).toBeUndefined();
  });

  it('closes the open request and cancels a live retry at shutdown', () => {
    const live = run(
      [failed(1, 'unreachable'), { type: 'session_switch', checks: ready, now: 20 }],
      holding(),
    );

    const { commands } = run([{ type: 'session_shutdown' }], live.state);

    expect(commands).toEqual([
      { type: 'close', generation: 2 },
      { type: 'cancel', timer: 'retry' },
      { type: 'cancel', timer: 'recheck' },
    ]);
  });

  it('does nothing after shutdown', () => {
    const stopped = run([{ type: 'session_shutdown' }], holding()).state;

    expect(stopped.phase).toBe('off');

    const { commands } = run(
      [answer(1, two), agentEnd(), retryDue(99), failed(1, 'unreachable'), recheckDue(ready)],
      stopped,
    );

    expect(commands).toEqual([]);
  });

  it('does nothing at all in a subagent session', () => {
    const { commands } = run([
      { type: 'session_start', agent: 'sub', env, now: 0 },
      agentEnd(),
      { type: 'session_switch', checks: ready, now: 1 },
      retryDue(2),
      { type: 'session_shutdown' },
    ]);

    expect(commands).toEqual([]);
    expect(run([{ type: 'session_start', agent: 'sub', env, now: 0 }]).state).toEqual({
      ...initialState,
      phase: 'off',
    });
  });

  describe('asks nothing and logs one fixed line without a token', () => {
    const cases: [string, Record<string, string>][] = [
      ['unset', {}],
      ['empty', { RIPPLE_TOKEN: '' }],
    ];
    for (const [name, given] of cases) {
      it(`when RIPPLE_TOKEN is ${name}`, () => {
        const { commands } = run([
          { type: 'session_start', agent: 'main', env: given, now: 0 },
          agentEnd(),
          retryDue(2000),
        ]);

        expect(commands).toEqual([{ type: 'log', line: lines.tokenUnset }]);
        expect(run([{ type: 'session_start', agent: 'main', env: given, now: 0 }]).state).toEqual({
          ...initialState,
          phase: 'off',
        });
      });
    }
  });

  it('asks nothing and logs one fixed line when RIPPLE_PORT is not a port', () => {
    const { commands } = run([
      { type: 'session_start', agent: 'main', env: { ...env, RIPPLE_PORT: '70000' }, now: 0 },
      agentEnd(),
    ]);

    expect(commands).toEqual([{ type: 'log', line: lines.portInvalid }]);
  });

  it('sends no pointer without a valid name, and asks for the name again through the backoff', () => {
    const { state, commands } = run([start, failed(1, 'name_invalid'), retryDue(1010)]);

    expect(commands).toEqual([
      ...openCommand(1, true),
      { type: 'log', line: lines.causes.name_invalid },
      retryIn(1000),
      ...openCommand(2, true),
    ]);
    expect(state.name).toBeUndefined();
  });

  describe('starts afresh when the session switches during a turn, since OMP abandons that run', () => {
    it('opens a new request on session_switch during a turn', () => {
      const working = run([agentStart], holding()).state;

      const { state, commands } = run(
        [{ type: 'session_switch', checks: ready, now: 30 }],
        working,
      );

      expect(commands).toEqual(openCommand(2));
      expect(state.turn).toBe(false);
    });

    it('opens a new request when the session changes during the turn a pointer started', () => {
      const pointerTurn = run([answer(1, two), agentStart], holding()).state;

      const { state, commands } = run(
        [{ type: 'session_switch', checks: ready, now: 30 }],
        pointerTurn,
      );

      expect(commands).toEqual(openCommand(2));
      expect(state.pointerSent).toBe(false);
    });

    it('changes nothing on session_branch during a turn, since a branch keeps the run', () => {
      const working = run([agentStart], holding()).state;

      const { state, commands } = run(
        [{ type: 'session_branch', checks: ready, now: 30 }],
        working,
      );

      expect(commands).toEqual([]);
      expect(state).toEqual(working);
    });

    it('offers a count kept in the abandoned turn', () => {
      const keptInTurn = run([agentStart, answer(1, two, busy)], holding()).state;

      const { commands } = run([{ type: 'session_switch', checks: ready, now: 30 }], keptInTurn);

      expect(commands).toEqual(sendTwo);
    });

    it('opens no second request when the abandoned run ends late', () => {
      const switched = run(
        [agentStart, { type: 'session_switch', checks: ready, now: 30 }],
        holding(),
      ).state;

      const { commands } = run([agentEnd(ready, 40)], switched);

      expect(commands).toEqual([]);
    });

    it('keeps the count and opens nothing more when the session changes while a count is kept', () => {
      const { commands } = run([{ type: 'session_switch', checks: blocked, now: 30 }], keeping());

      expect(commands).toEqual([recheck]);
    });
  });

  it('opens at the end of the next turn after a session change cancelled a waiting retry', () => {
    const changed = run(
      [failed(1, 'unreachable'), { type: 'session_switch', checks: ready, now: 20 }, agentStart],
      holding(),
    ).state;

    const { commands } = run([agentEnd(ready, 40), agentStart, agentEnd(ready, 60)], changed);

    expect(commands).toEqual([
      ...openCommand(3),
      { type: 'close', generation: 3 },
      ...openCommand(4),
    ]);
  });

  it('keeps a kept count when a late answer without news comes', () => {
    const keptInTurn = run([agentStart], keeping()).state;

    const { state } = run([answer(1, { kind: 'empty' })], keptInTurn);

    expect(state.kept).toEqual({ unread: 2, other: 0 });
  });

  it('does nothing when a recheck falls due with nothing kept', () => {
    const replaced = run([answer(1, { kind: 'replaced' })], holding()).state;

    const { commands } = run([recheckDue(ready)], replaced);

    expect(commands).toEqual([]);
  });

  it('offers a kept count with the checks of a branch between turns', () => {
    const { commands } = run([{ type: 'session_branch', checks: ready, now: 30 }], keeping());

    expect(commands).toEqual(sendTwo);
  });

  it('doubles the wait after a quick failure late in a long session', () => {
    const late = run([failed(1, 'unreachable', 100), retryDue(100_000)], holding()).state;

    const { commands } = run([failed(2, 'unreachable', 100_010)], late);

    expect(commands).toEqual([retryIn(2000)]);
  });

  it('ignores a second session_start', () => {
    const { state, commands } = run([start], holding());

    expect(commands).toEqual([]);
    expect(state).toEqual(holding());
  });

  it('ignores every input before session_start', () => {
    const { commands } = run([agentEnd(), agentStart, start]);

    expect(commands).toEqual(openCommand(1, true));
  });

  it('keeps doubling the wait across a turn that no pointer started', () => {
    const failing = run(
      [failed(1, 'unreachable'), retryDue(1010), failed(2, 'unreachable', 1020)],
      holding(),
    ).state;

    const { commands } = run(
      [agentStart, agentEnd(ready, 1100), retryDue(3100), failed(3, 'unreachable', 3110)],
      failing,
    );

    expect(
      commands.flatMap((command) => (command.type === 'schedule' ? [command.ms] : [])),
    ).toEqual([4000]);
  });

  it('opens nothing when a retry falls due while a request is open', () => {
    const changed = run(
      [failed(1, 'unreachable'), { type: 'session_switch', checks: ready, now: 20 }],
      holding(),
    ).state;

    const { commands } = run([retryDue(1010)], changed);

    expect(commands).toEqual([]);
  });

  it('changes nothing for a failure of a request already closed', () => {
    const closed = run([agentStart], holding()).state;

    const { state, commands } = run([failed(1, 'unreachable')], closed);

    expect(commands).toEqual([]);
    expect(state).toEqual(closed);
  });

  it('replaces a kept count with a newer late one', () => {
    const working = run([agentStart], keeping()).state;
    const five: Answer = { kind: 'news', count: { unread: 5, other: 0 } };

    const { state } = run([answer(1, five, busy)], working);

    expect(state.kept).toEqual({ unread: 5, other: 0 });
  });

  describe('sends news the daemon answered once the session is ready, never into a turn', () => {
    // A late answer reaches a session in a turn (its request closed by agent_start) or between
    // turns (closed by a session switch, which opened generation 2); a current one only between
    // turns, since a request is open only then.
    const lateInTurn = () => run([agentStart], holding()).state;
    const lateBetween = () =>
      run([{ type: 'session_switch', checks: ready, now: 5 }], holding()).state;
    const cases: [string, () => State, Checks, Command[]][] = [
      ['late, in a turn, ready', lateInTurn, ready, []],
      ['late, in a turn, blocked', lateInTurn, blocked, []],
      ['late, between turns, ready', lateBetween, ready, sendTwo],
      ['late, between turns, blocked', lateBetween, blocked, [recheck]],
      ['current, ready', holding, ready, sendTwo],
      ['current, blocked', holding, blocked, [recheck]],
    ];
    for (const [name, from, checks, expected] of cases) {
      it(name, () => {
        const { state, commands } = run([answer(1, two, checks)], from());

        expect(commands).toEqual(expected);
        expect(state.kept).toEqual(
          sends(expected).length > 0 ? undefined : { unread: 2, other: 0 },
        );
      });
    }

    it('sends the count kept in a turn at its end', () => {
      const kept = run([answer(1, two, busy)], lateInTurn()).state;

      const { commands } = run([agentEnd()], kept);

      expect(commands).toEqual(sendTwo);
    });
  });

  it('logs a pointer OMP refused once and asks again through the backoff', () => {
    const sent = run([answer(1, two)], holding()).state;

    const { commands } = run([{ type: 'send_failed', now: 11 }], sent);

    expect(commands).toEqual([{ type: 'log', line: lines.sendFailed }, retryIn(1000)]);
  });

  it('opens the next request when the retry after a refused pointer falls due', () => {
    const refused = run([answer(1, two), { type: 'send_failed', now: 11 }], holding()).state;

    const { commands } = run([retryDue(1011)], refused);

    expect(commands).toEqual(openCommand(2));
  });

  it('takes a refusal that comes once the pointer started its turn for nothing', () => {
    const working = run([answer(1, two), agentStart], holding()).state;

    const { state, commands } = run([{ type: 'send_failed', now: 20 }], working);

    expect(commands).toEqual([]);
    expect(state).toEqual(working);
  });

  it('keeps the request the end of the pointer turn opened when a late refusal comes', () => {
    const reopened = run([answer(1, two), agentStart, agentEnd()], holding()).state;

    const { commands } = run([{ type: 'send_failed', now: 30 }], reopened);

    expect(commands).toEqual([]);
  });

  it('backs a pointer OMP keeps refusing off to 30 s', () => {
    const refusals = [1, 2, 3, 4, 5, 6].flatMap((generation) => [
      answer(generation, two, ready, generation * 100),
      { type: 'send_failed', now: generation * 100 + 1 } as const,
      retryDue(generation * 100 + 50),
    ]);

    const { commands } = run(refusals, holding());

    expect(
      commands.flatMap((command) => (command.type === 'schedule' ? [command.ms] : [])),
    ).toEqual([1000, 2000, 4000, 8000, 16000, 30000]);
  });

  it('logs only the first pointer OMP refuses, and sends no refused pointer again', () => {
    const refusedOnce = run(
      [answer(1, two), { type: 'send_failed', now: 11 }, retryDue(1011)],
      holding(),
    ).state;

    const { commands } = run(
      [answer(2, two, ready, 1020), { type: 'send_failed', now: 1021 }],
      refusedOnce,
    );

    expect(commands).toEqual([...sendTwo, retryIn(2000)]);
  });
});

// What OMP and the daemon would see, beside the core's own state: OMP's real turn, the request
// open by the commands so far, the live retry and recheck timers, a pointer OMP took and has not yet
// run to the end of its turn, whether the last answer said a newer request took over, and whether
// an open may come next. The walk judges the core by these, never by its own beliefs.
type World = {
  state: State;
  turn: boolean;
  open: boolean;
  retryLive: boolean;
  recheckLive: boolean;
  pointerInFlight: boolean;
  replaced: boolean;
  separated: boolean;
};

const answerKinds: Answer[] = [two, { kind: 'empty' }, { kind: 'replaced' }, { kind: 'stop' }];

// Every input OMP, the daemon or a timer can send from where the world stands.
const inputsFor = (world: World, now: number): Input[] => {
  const current = world.state.generation;
  const previous = Math.max(0, current - 1);
  const checksValues = [ready, blocked, busy];
  // OMP starts a session before any of its turns.
  if (world.state.phase === 'waiting') {
    return [{ ...start, now }];
  }
  return [
    ...(world.turn ? [] : [agentStart]),
    ...(world.turn ? checksValues.map((checks) => agentEnd(checks, now)) : []),
    { type: 'session_switch', checks: ready, now },
    { type: 'session_switch', checks: blocked, now },
    { type: 'session_branch', checks: ready, now },
    { type: 'session_branch', checks: blocked, now },
    // The shell asks `agents` for the name before it asks `news`.
    ...(world.open && world.state.name === undefined ? [named(current)] : []),
    ...(world.open && world.state.name !== undefined
      ? [
          ...answerKinds.map((kind) => answer(current, kind, ready, now)),
          answer(current, two, blocked, now),
        ]
      : []),
    ...(world.open ? [failed(current, 'unreachable', now)] : []),
    // A late answer: a request reaches `news` only after its `named`, which sets the name.
    ...(world.state.name === undefined
      ? []
      : [answer(previous, two, ready, now), answer(previous, two, blocked, now)]),
    ...(world.retryLive ? [retryDue(now)] : []),
    ...(world.recheckLive ? [recheckDue(ready, now), recheckDue(blocked, now)] : []),
    ...(world.pointerInFlight ? [{ type: 'send_failed', now } as const] : []),
    { type: 'session_shutdown' },
  ];
};

const separators: Input['type'][] = ['agent_end', 'session_switch', 'session_branch', 'retry_due'];

// The world after OMP's own part of an input: a turn starts or ends, a switch abandons it with the
// pointer that started it, a refusal drops the pointer, a timer that falls due is spent.
// Whether an input answers, or fails, the request open in the world.
const answersOpen = (world: World, input: Input): boolean =>
  (input.type === 'answer' || input.type === 'failed') &&
  world.open &&
  input.generation === world.state.generation;

// Whether the last answer said a newer request took over, after an input.
const replacedAfter = (world: World, input: Input): boolean =>
  input.type === 'answer' && answersOpen(world, input)
    ? input.answer.kind === 'replaced'
    : world.replaced;

const turnEnders: Input['type'][] = ['agent_end', 'session_switch'];
const pointerEnders: Input['type'][] = ['agent_end', 'session_switch', 'send_failed'];

const afterInput = (world: World, input: Input): World => ({
  ...world,
  turn: input.type === 'agent_start' || (world.turn && !turnEnders.includes(input.type)),
  open: world.open && !answersOpen(world, input),
  retryLive: world.retryLive && input.type !== 'retry_due',
  recheckLive: world.recheckLive && input.type !== 'recheck_due',
  pointerInFlight: world.pointerInFlight && !pointerEnders.includes(input.type),
  replaced: replacedAfter(world, input),
  separated: world.separated || separators.includes(input.type),
});

// The world after one command, and the invariants it breaks.
const afterCommand = (world: World, command: Command): { world: World; broken: string[] } => {
  switch (command.type) {
    case 'open':
      return {
        world: { ...world, open: true, separated: false, replaced: false },
        broken: [
          ...(world.open ? ['an open while a request is open'] : []),
          ...(world.separated ? [] : ['two opens with nothing between them']),
        ],
      };
    case 'send':
      return {
        world: { ...world, pointerInFlight: true },
        broken: world.turn ? ['a send into a running turn'] : [],
      };
    case 'close':
      return { world: { ...world, open: false }, broken: [] };
    case 'schedule':
    case 'cancel':
      return {
        world: {
          ...world,
          [command.timer === 'retry' ? 'retryLive' : 'recheckLive']: command.type === 'schedule',
        },
        broken: [],
      };
    case 'log':
      return { world, broken: [] };
  }
};

// The world after the core's commands, and the invariants they break on the way.
const afterCommands = (world: World, commands: Command[]) => {
  let next = world;
  const broken: string[] = [];
  for (const command of commands) {
    const after = afterCommand(next, command);
    next = after.world;
    broken.push(...after.broken);
  }
  const sendAt = commands.findIndex((command) => command.type === 'send');
  broken.push(...(sendAt >= 0 && sendAt < commands.length - 1 ? ['a command after a send'] : []));
  return { next, broken };
};

// The invariants of `step` one input breaks from where the world stands, and the next world.
const checkStep = (world: World, input: Input): { next: World; broken: string[] } => {
  const { state, commands } = step(world.state, input);
  const { next, broken } = afterCommands({ ...afterInput(world, input), state }, commands);
  const kept = state.kept !== undefined;
  const going =
    next.open ||
    next.retryLive ||
    (kept && next.recheckLive) ||
    next.pointerInFlight ||
    next.replaced;
  const rules: [boolean, string][] = [
    [world.state.phase === 'off' && commands.length > 0, 'a command after shutdown'],
    [state.phase === 'on' && !next.turn && !going, 'nothing going while OMP is idle'],
  ];
  const failing = rules.filter(([broke]) => broke).map(([, invariant]) => invariant);
  return { next, broken: [...broken, ...failing] };
};

describe('The OMP extension core over every input sequence', () => {
  // From session_start, inputs follow what OMP can send: a turn ends only once it started, a timer
  // falls due only while live, a refusal comes only for a pointer in flight. Length 8 holds each
  // lost wake of the review rounds (the longest takes six inputs from session_start) and walks 4.6
  // million steps in about 2.5 s on the host; length 9 walks 47 million in about 28 s.
  const depth = 8;

  it(`keeps every invariant of step over every sequence of ${depth} inputs`, () => {
    const broken = new Map<string, string>();
    const walk = (world: World, path: string[], now: number) => {
      for (const input of path.length < depth ? inputsFor(world, now) : []) {
        const { next, broken: found } = checkStep(world, input);
        const route = [...path, input.type];
        for (const invariant of found.filter((each) => !broken.has(each))) {
          broken.set(invariant, route.join(' > '));
        }
        if (next.state.phase !== 'off') {
          walk(next, route, now + 10_000);
        }
      }
    };
    const begin: World = {
      state: initialState,
      turn: false,
      open: false,
      retryLive: false,
      recheckLive: false,
      pointerInFlight: false,
      replaced: false,
      separated: true,
    };

    walk(begin, [], 10);

    expect(Object.fromEntries(broken)).toEqual({});
  }, 30_000);
});
