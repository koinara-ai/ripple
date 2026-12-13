import { describe, expect, it } from 'bun:test';
import { stampedLine } from '../headless-harnesses';
import {
  checkOmpRun,
  extensionsMatch,
  idleAt,
  isolationProblems,
  isRpcReady,
  modelIn,
  namesRippleOrHerdrVariable,
  type OmpSession,
  ompPromptLine,
  ompRunIsOver,
  ompSessionChecks,
  ompSessionOf,
  readyForBusyNote,
  singlePid,
  wakesOnlyInSession,
} from '../omp-wake-verdict';
import { composeWakeRunToml } from '../opencode-verdict';

const frame = (at: number, value: unknown) => stampedLine(at, JSON.stringify(value));
const userMessage = (at: number, content: unknown) =>
  frame(at, { type: 'message_end', messageId: 'm', message: { role: 'user', content } });

describe('The OMP wake run', () => {
  it('sends a prompt as one RPC command line', () => {
    expect(JSON.parse(ompPromptLine('setup', 'Handle "your" inbox.'))).toEqual({
      id: 'setup',
      type: 'prompt',
      message: 'Handle "your" inbox.',
    });
    expect(ompPromptLine('a', 'b').endsWith('\n')).toBe(true);
  });

  it('reads user messages, as text or text parts, and turn starts and ends', () => {
    const transcript = [
      frame(1, { type: 'agent_start' }),
      userMessage(2, 'Set up.'),
      frame(3, { type: 'message_end', message: { role: 'assistant', content: 'ok' } }),
      frame(4, { type: 'agent_end' }),
      userMessage(5, [
        { type: 'text', text: '<ripple>news for builder. ' },
        { type: 'image', data: '' },
        { type: 'text', text: 'Call the ripple wait tool.</ripple>' },
      ]),
      'not json at all\n',
      stampedLine(6, 'OMP printed this'),
    ].join('');

    expect(ompSessionOf(transcript)).toEqual({
      user: [
        { text: 'Set up.', created: 2 },
        { text: '<ripple>news for builder. Call the ripple wait tool.</ripple>', created: 5 },
      ],
      turnStarts: [1],
      turnEnds: [4],
      toolEnds: [],
    });
  });

  it('reads a run of several model loops as one turn, ended only by a terminal agent_end', () => {
    const transcript = [
      frame(1, { type: 'agent_start' }),
      frame(2, { type: 'agent_end', isTerminal: false }),
      frame(3, { type: 'agent_start' }),
      frame(4, { type: 'agent_end', isTerminal: true }),
      frame(5, { type: 'agent_start' }),
      frame(6, { type: 'agent_end' }),
    ].join('');

    const session = ompSessionOf(transcript);

    expect([session.turnStarts, session.turnEnds]).toEqual([
      [1, 5],
      [4, 6],
    ]);
  });

  it('tells idle by turns ended against turns started', () => {
    const session = { user: [], turnStarts: [1, 10], turnEnds: [5, 20], toolEnds: [] };

    expect([0, 1, 5, 12, 20].map((time) => idleAt(session, time))).toEqual([
      false,
      false,
      true,
      false,
      true,
    ]);
  });

  describe('checks a session is isolated before anything is sent', () => {
    // Built at run time, so the hooks never see a whole home path.
    const operatorHome = ['', 'Users', 'op'].join('/');
    const run = {
      folder: '/run',
      port: 7999,
      home: '/harnesses/omp/home',
      daemonFolder: '/run/omp-daemon-builder',
    };
    const isolated = {
      HOME: '/harnesses/omp/home',
      OMP_DAEMON_DIR: '/run/omp-daemon-builder',
      XDG_CONFIG_HOME: '/run/config',
      RIPPLE_TOKEN: ['t', 'k'].join('-'),
      RIPPLE_PORT: '7999',
    };

    it('passes an isolated session', () => {
      expect(isolationProblems(isolated, run)).toEqual([]);
    });

    const broken: [string, Record<string, string | undefined>, string][] = [
      ["the operator's HOME", { HOME: operatorHome }, "HOME is not the harness's own"],
      [
        'no OMP daemon folder',
        { OMP_DAEMON_DIR: undefined },
        "OMP_DAEMON_DIR is not the session's own folder in the run",
      ],
      [
        'a sibling folder that shares the prefix',
        { OMP_DAEMON_DIR: '/run2/d' },
        "OMP_DAEMON_DIR is not the session's own folder in the run",
      ],
      [
        "the operator's XDG state",
        { XDG_STATE_HOME: `${operatorHome}/.local/state` },
        'XDG_STATE_HOME is set outside the run folder',
      ],
      [
        "the other agent's daemon folder",
        { OMP_DAEMON_DIR: '/run/omp-daemon-coordinator' },
        "OMP_DAEMON_DIR is not the session's own folder in the run",
      ],
      ...(['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'] as const).map(
        (name): [string, Record<string, string | undefined>, string] => [
          `${name} outside the run`,
          { [name]: `${operatorHome}/.x` },
          `${name} is set outside the run folder`,
        ],
      ),
      [
        'an XDG folder that only shares the run folder as a prefix',
        { XDG_DATA_HOME: '/run2/data' },
        'XDG_DATA_HOME is set outside the run folder',
      ],
      [
        'a Herdr socket',
        { HERDR_SOCKET_PATH: '/herdr.sock' },
        'HERDR_SOCKET_PATH is set: another wake path',
      ],
      ['no token', { RIPPLE_TOKEN: '' }, 'RIPPLE_TOKEN is not set'],
      ['another port', { RIPPLE_PORT: '7475' }, 'RIPPLE_PORT is not 7999'],
      ['a data folder', { RIPPLE_DATA_DIR: '/run/data' }, 'RIPPLE_DATA_DIR is set'],
      ['a Herdr pane', { HERDR_PANE_ID: 'p1' }, 'HERDR_PANE_ID is set: another wake path'],
      [
        'a Claude Code socket',
        { CLAUDE_CODE_MESSAGING_SOCKET: '/s' },
        'CLAUDE_CODE_MESSAGING_SOCKET is set: another wake path',
      ],
    ];
    for (const [name, change, problem] of broken) {
      it(`refuses ${name}`, () => {
        expect(isolationProblems({ ...isolated, ...change }, run)).toEqual([problem]);
      });
    }
  });

  describe('checks each session got one pointer per idle stretch that news reached', () => {
    const pointerFor = (agent: string, created: number) => ({
      text: `<ripple>1 new message for ${agent}. Call the ripple wait tool.</ripple>`,
      created,
    });
    const message = (id: string, to: string, at: number, readAt?: number) => ({
      id,
      kind: 'note',
      from: 'x',
      to,
      sent_at: new Date(at).toISOString(),
      state: 'read',
      ...(readAt === undefined ? {} : { read_at: new Date(readAt).toISOString() }),
    });
    // The setup turn 1-5; a pointer at 10 starts the turn 10-20; a pointer at 30 the turn 30-40.
    const builder = {
      user: [{ text: 'Set up.', created: 1 }, pointerFor('builder', 10), pointerFor('builder', 30)],
      turnStarts: [1, 10, 30],
      turnEnds: [5, 20, 40],
      toolEnds: [],
    };
    const checksOf = (summaries: ReturnType<typeof message>[], session = builder) =>
      ompSessionChecks('builder', { session, setupPrompt: 'Set up.' }, summaries);

    it('passes two stretches, one with two messages, and mid-turn news the turn read itself', () => {
      const summaries = [
        message('m1', 'builder', 9),
        message('m2', 'builder', 9.5),
        message('busy', 'builder', 12, 13),
        message('m3', 'builder', 15, 18),
        message('m4', 'builder', 25),
      ];

      expect(checksOf(summaries)).toEqual({
        "builder's session got its setup prompt and nothing else but pointers": true,
        "builder's session got pointers for builder only": true,
        'builder got one pointer per idle stretch that news reached (2)': true,
        "every pointer of builder's session started a turn while the session was idle": true,
      });
    });

    it('expects a pointer after a turn for mid-turn news it left unread', () => {
      const summaries = [message('m1', 'builder', 9), message('m3', 'builder', 15, 31)];

      expect(
        checksOf(summaries)['builder got one pointer per idle stretch that news reached (2)'],
      ).toBe(true);
    });

    it('expects no pointer for mid-turn news read before its turn ended', () => {
      const summaries = [
        message('m1', 'builder', 9),
        message('m3', 'builder', 15, 19),
        message('m4', 'builder', 25),
      ];

      expect(
        checksOf(summaries)['builder got one pointer per idle stretch that news reached (2)'],
      ).toBe(true);
    });

    it('fails a stretch that news reached and no pointer followed', () => {
      const summaries = [
        message('m1', 'builder', 9),
        message('m4', 'builder', 25),
        message('m5', 'builder', 45),
      ];

      expect(
        checksOf(summaries)['builder got one pointer per idle stretch that news reached (3)'],
      ).toBe(false);
    });

    it('fails a pointer that arrived inside a running turn', () => {
      const inTurn = { ...builder, user: [...builder.user, pointerFor('builder', 35)] };

      expect(
        checksOf([message('m1', 'builder', 9)], inTurn)[
          "every pointer of builder's session started a turn while the session was idle"
        ],
      ).toBe(false);
    });

    it('fails a pointer for another agent, and a user message that is neither', () => {
      const strange = {
        ...builder,
        user: [...builder.user, pointerFor('coordinator', 30), { text: 'hello', created: 30 }],
      };

      const checks = checksOf([], strange);

      expect(checks["builder's session got pointers for builder only"]).toBe(false);
      expect(checks["builder's session got its setup prompt and nothing else but pointers"]).toBe(
        false,
      );
    });
  });

  describe("checks the busy case by OMP's signal", () => {
    const pointer = (created: number) => ({
      text: '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
      created,
    });
    const session = (user: { text: string; created: number }[]) => ({
      user: [{ text: 'Set up.', created: 1 }, ...user],
      turnStarts: [1, 10, 30],
      turnEnds: [5, 20, 40],
      toolEnds: [],
    });
    const busyChecks = (builder: OmpSession, noteSentAt: number) => {
      const checks = checkOmpRun({
        summaries: [],
        sessions: {
          coordinator: { session: session([]), setupPrompt: 'Set up.' },
          builder: { session: builder, setupPrompt: 'Set up.' },
        },
        busyNote: { id: 'busy', sentAt: noteSentAt },
      });
      return [
        checks["the script sent its busy note while the builder worked, by OMP's signal"],
        checks[
          'the builder got no pointer before the turn it worked on when the busy note came ended'
        ],
      ];
    };

    it('passes a note sent mid-turn with the next pointer after that turn', () => {
      expect(busyChecks(session([pointer(10), pointer(30)]), 12)).toEqual([true, true]);
    });

    it('fails a note sent while the builder was idle', () => {
      expect(busyChecks(session([pointer(10), pointer(30)]), 25)[0]).toBe(false);
    });

    it('fails a pointer that came before that turn ended', () => {
      const early = { ...session([pointer(10), pointer(15)]), turnStarts: [1, 10, 15] };

      expect(busyChecks(early, 12)[1]).toBe(false);
    });

    it('fails a run with no busy note', () => {
      const checks = checkOmpRun({
        summaries: [],
        sessions: {
          coordinator: { session: session([]), setupPrompt: 'Set up.' },
          builder: { session: session([]), setupPrompt: 'Set up.' },
        },
        busyNote: undefined,
      });

      expect(
        checks["the script sent its busy note while the builder worked, by OMP's signal"],
      ).toBe(false);
    });
  });

  describe('sends the busy note only once the woken builder has called wait', () => {
    const pointer = {
      text: '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
      created: 10,
    };
    const woken = {
      user: [{ text: 'Set up.', created: 1 }, pointer],
      turnStarts: [1, 10],
      turnEnds: [5],
      toolEnds: [3, 12],
    };
    const cases: [string, typeof woken, number, boolean][] = [
      ['after its first tool call of the woken turn', woken, 13, true],
      ['before that call returned', woken, 11, false],
      ['with no pointer yet', { ...woken, user: [woken.user[0] ?? pointer] }, 13, false],
      ['once the woken turn ended', { ...woken, turnEnds: [5, 12] }, 13, false],
      ['with only a tool call of the setup turn', { ...woken, toolEnds: [3] }, 13, false],
    ];
    for (const [name, session, now, expected] of cases) {
      it(name, () => {
        expect(readyForBusyNote(session, now)).toBe(expected);
      });
    }
  });

  it('accepts a ripple.toml that wakes through in-session only', () => {
    const toml = composeWakeRunToml({ wake: 'in-session', agents: [], skillFolders: [] });

    expect(wakesOnlyInSession(toml)).toBe(true);
    expect(wakesOnlyInSession(toml.replace('"in-session"', '["in-session"]'))).toBe(true);
    expect(wakesOnlyInSession(toml.replace('"in-session"', '["herdr", "in-session"]'))).toBe(false);
    expect(wakesOnlyInSession(toml.replace('"in-session"', '"herdr"'))).toBe(false);
    expect(wakesOnlyInSession('version = 1\n')).toBe(false);
  });
});

describe("The OMP wake run's limits and lookups", () => {
  const pointer = (agent: string, created: number) => ({
    text: `<ripple>1 new message for ${agent}. Call the ripple wait tool.</ripple>`,
    created,
  });
  const note = (id: string, to: string, at: number, readAt?: number) => ({
    id,
    kind: 'note',
    from: 'x',
    to,
    sent_at: new Date(at).toISOString(),
    state: 'read',
    ...(readAt === undefined ? {} : { read_at: new Date(readAt).toISOString() }),
  });
  // The setup turn 1-5; a pointer at 10 starts the turn 10-20.
  const builder = {
    user: [{ text: 'Set up.', created: 1 }, pointer('builder', 10)],
    turnStarts: [1, 10],
    turnEnds: [5, 20],
    toolEnds: [],
  };
  const stretchCheck = (summaries: ReturnType<typeof note>[]) =>
    ompSessionChecks('builder', { session: builder, setupPrompt: 'Set up.' }, summaries)[
      'builder got one pointer per idle stretch that news reached (1)'
    ];

  it('counts news sent while idle and read in the turn its pointer started', () => {
    expect(stretchCheck([note('m1', 'builder', 9, 12)])).toBe(true);
  });

  it('owes a pointer for mid-turn news read only as its turn ended', () => {
    const summaries = [note('m1', 'builder', 15, 20)];

    expect(
      ompSessionChecks('builder', { session: builder, setupPrompt: 'Set up.' }, summaries)[
        'builder got one pointer per idle stretch that news reached (1)'
      ],
    ).toBe(true);
  });

  it('ignores news for another agent when counting stretches', () => {
    expect(stretchCheck([note('m1', 'builder', 9), note('m2', 'coordinator', 25)])).toBe(true);
  });

  it('ignores an agent_end outside a run', () => {
    const session = ompSessionOf(
      [
        frame(1, { type: 'agent_end' }),
        frame(2, { type: 'agent_start' }),
        frame(3, { type: 'agent_end' }),
      ].join(''),
    );

    expect([session.turnStarts, session.turnEnds]).toEqual([[2], [3]]);
  });

  it('skips a frame whose time is not a number, and a non-text part that carries text', () => {
    const transcript = [
      `${JSON.stringify({ at: 'soon', line: JSON.stringify({ type: 'agent_start' }) })}\n`,
      userMessage(2, [
        { type: 'image', text: 'not shown' },
        { type: 'text', text: 'shown' },
      ]),
    ].join('');

    const session = ompSessionOf(transcript);

    expect([session.turnStarts, session.user]).toEqual([[], [{ text: 'shown', created: 2 }]]);
  });

  it('is idle at the very time a turn ends, and working at the very time one starts', () => {
    expect([idleAt(builder, 5), idleAt(builder, 10), idleAt(builder, 20)]).toEqual([
      true,
      false,
      true,
    ]);
  });

  it('sends the busy note when the first tool call ends at the pointer or right now', () => {
    const woken = { ...builder, turnEnds: [5], toolEnds: [10] };

    expect([
      readyForBusyNote(woken, 10),
      readyForBusyNote({ ...woken, toolEnds: [12] }, 12),
    ]).toEqual([true, true]);
  });

  it('takes no text that only contains a pointer for a pointer', () => {
    const session = {
      ...builder,
      user: [...builder.user, { text: `x${pointer('builder', 30).text}`, created: 30 }],
    };

    const checks = ompSessionChecks('builder', { session, setupPrompt: 'Set up.' }, []);

    expect(checks["builder's session got its setup prompt and nothing else but pointers"]).toBe(
      false,
    );
  });

  describe('checks the busy case at its limits', () => {
    const woken = {
      ...builder,
      user: [...builder.user, pointer('builder', 30)],
      turnStarts: [1, 10, 30],
      turnEnds: [5, 20, 40],
    };
    const busyChecks = (session: typeof woken, sentAt: number) =>
      checkOmpRun({
        summaries: [],
        sessions: {
          coordinator: { session: builder, setupPrompt: 'Set up.' },
          builder: { session, setupPrompt: 'Set up.' },
        },
        busyNote: { id: 'busy', sentAt },
      })['the builder got no pointer before the turn it worked on when the busy note came ended'];

    it('passes a pointer that comes at the very end of that turn', () => {
      const atEnd = {
        ...woken,
        user: [...builder.user, pointer('builder', 20)],
        turnStarts: [1, 10, 20],
        turnEnds: [5, 20, 40],
      };

      expect(busyChecks(atEnd, 12)).toBe(true);
    });

    it('fails a pointer in the same instant as the note, before that turn ended', () => {
      const same = { ...woken, user: [...builder.user, pointer('builder', 12)] };

      expect(busyChecks(same, 12)).toBe(false);
    });

    it('passes a plain user message that comes after the note, before that turn ended', () => {
      const plain = { ...woken, user: [...woken.user, { text: 'hello', created: 14 }] };

      expect(busyChecks(plain, 12)).toBe(true);
    });
  });

  describe("checks the coordinator acknowledged the builder's result", () => {
    const result = {
      id: 'r',
      kind: 'result',
      from: 'builder',
      to: 'coordinator',
      sent_at: new Date(1).toISOString(),
      state: 'acknowledged',
    };
    const cases: [string, Partial<typeof result>, boolean][] = [
      ['an acknowledged result', {}, true],
      ['a note in its place', { kind: 'note' }, false],
      ['a result from another agent', { from: 'script' }, false],
      ['a result only read', { state: 'read' }, false],
    ];
    for (const [name, change, expected] of cases) {
      it(`for ${name}`, () => {
        const checks = checkOmpRun({
          summaries: [{ ...result, ...change }],
          sessions: {
            coordinator: { session: builder, setupPrompt: 'Set up.' },
            builder: { session: builder, setupPrompt: 'Set up.' },
          },
          busyNote: undefined,
        });

        expect(checks['coordinator acknowledged the result']).toBe(expected);
      });
    }
  });

  it('refuses a ripple.toml with two wake lines', () => {
    expect(wakesOnlyInSession('wake = "in-session"\nwake = "in-session"\n')).toBe(false);
  });

  describe('reads the one pid listening on a port', () => {
    it('for one pid', () => {
      expect(singlePid('4321\n')).toBe(4321);
    });
    for (const [name, output] of [
      ['none', ''],
      ['several', '12\n34\n'],
      ['a word', 'abc\n'],
      ['zero', '0\n'],
    ]) {
      it(`refuses ${name}`, () => {
        expect(() => singlePid(output ?? '')).toThrow('expected one process listening');
      });
    }
  });

  it('tells a command line that names a RIPPLE_ or HERDR_ variable', () => {
    expect(
      ['bun RIPPLE_PORT=1 x', 'x HERDR_PANE_ID=p', 'x MY_RIPPLE_PORT=1', 'ripple serve'].map(
        namesRippleOrHerdrVariable,
      ),
    ).toEqual([true, true, false, false]);
  });

  it('tells a session whose RPC wire said ready', () => {
    expect([
      isRpcReady(frame(1, { type: 'ready' })),
      isRpcReady(frame(1, { type: 'agent_start' })),
    ]).toEqual([true, false]);
  });

  it("reads OMP's default model, or says it does not know", () => {
    expect([
      modelIn('modelRoles:\n  default: github-copilot/gpt-6-luna\ntheme:\n  dark: x\n'),
      modelIn('theme:\n  dark: x\n'),
    ]).toEqual(['github-copilot/gpt-6-luna', 'unknown']);
  });

  it('matches installed extensions only when each is the source and one was installed', () => {
    expect([
      extensionsMatch(['a', 'a'], 'a'),
      extensionsMatch(['a', 'b'], 'a'),
      extensionsMatch([], 'a'),
    ]).toEqual([true, false, false]);
  });

  describe('ends the run', () => {
    const acknowledged = (id: string, kind: string) => ({
      ...note(id, 'builder', 1),
      kind,
      state: 'acknowledged',
    });
    const over = (change: Partial<Parameters<typeof ompRunIsOver>[0]> = {}) =>
      ompRunIsOver({
        summaries: [acknowledged('busy', 'note'), acknowledged('r', 'result')],
        busyNote: 'busy',
        sessions: [builder],
        now: 30,
        quietMilliseconds: 30_000,
        ...change,
      });

    it('once the busy note and the result are acknowledged, both agents idle and all quiet 30 s', () => {
      expect(over()).toBe(true);
    });

    const notYet: [string, Partial<Parameters<typeof ompRunIsOver>[0]>][] = [
      ['with no busy note', { busyNote: undefined }],
      ['with the busy note unacknowledged', { summaries: [acknowledged('r', 'result')] }],
      ['with no acknowledged result', { summaries: [acknowledged('busy', 'note')] }],
      ['before 30 s of quiet', { quietMilliseconds: 29_999 }],
      ['while an agent works', { now: 15 }],
    ];
    for (const [name, change] of notYet) {
      it(`not ${name}`, () => {
        expect(over(change)).toBe(false);
      });
    }
  });
});
