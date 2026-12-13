import { describe, expect, it } from 'bun:test';
import {
  checkOpenCodeRun,
  composeWakeRunToml,
  environmentNames,
  filesChanged,
  hasWakeFlag,
  holdsOnlyTheToken,
  installChecks,
  isolatedFrom,
  leavesSomethingBehind,
  linesNaming,
  listedHash,
  listensOnItsOwnPort,
  openCodeRunIsOver,
  operatorOpenCodeFolders,
  type RunSessions,
  runPassed,
  secretFileCount,
  secretsOf,
  sessionIdIn,
  sessionMessagesOf,
} from '../opencode-verdict';
import type { MessageSummary } from '../real-run-conversation';

const pointer = (agent: string, count = 1) =>
  `<ripple>${count} new ${count === 1 ? 'message' : 'messages'} for ${agent}. Call the ripple wait tool.</ripple>`;

const summary = (kind: string, from: string, to: string, state = 'read'): MessageSummary => ({
  id: `msg_${kind}${from}`,
  kind,
  from,
  to,
  sent_at: '2026-12-13T00:00:00.000Z',
  state,
});

// The flow of a passing run: the script's note while the builder works, then the four messages.
const flow = [
  summary('note', 'script', 'builder', 'acknowledged'),
  summary('note', 'coordinator', 'builder'),
  summary('question', 'builder', 'coordinator'),
  summary('answer', 'coordinator', 'builder'),
  summary('result', 'builder', 'coordinator', 'acknowledged'),
];

const passingSessions = (): RunSessions => ({
  coordinator: {
    setupPrompt: 'set up the coordinator',
    messages: [
      { text: 'set up the coordinator', created: 50 },
      { text: pointer('coordinator'), created: 60 },
      { text: pointer('coordinator'), created: 80 },
    ],
  },
  builder: {
    setupPrompt: 'set up the builder',
    messages: [
      { text: 'set up the builder', created: 1 },
      { text: pointer('builder'), created: 12 },
      { text: pointer('builder'), created: 55 },
      { text: pointer('builder'), created: 70 },
    ],
  },
});

const busy = { noteSentAt: 5, builderListedActive: true, turnEnds: [3, 11, 40] };

const failedChecks = (checklist: Record<string, boolean>) =>
  Object.entries(checklist)
    .filter(([, met]) => !met)
    .map(([check]) => check);

describe('The checklist of an OpenCode wake run', () => {
  it('meets every check for a run whose pointers each follow one batch', () => {
    const checklist = checkOpenCodeRun({ summaries: flow, sessions: passingSessions(), busy });

    expect(failedChecks(checklist)).toEqual([]);
  });
  it('fails a session that got a prompt besides its setup prompt and the pointers', () => {
    const sessions = passingSessions();
    sessions.builder.messages.push({ text: 'please go on', created: 90 });

    const checklist = checkOpenCodeRun({ summaries: flow, sessions, busy });

    expect(failedChecks(checklist)).toEqual([
      "builder's session got its setup prompt and nothing else but pointers",
    ]);
  });
  it('fails a session that got a pointer for another agent', () => {
    const sessions = passingSessions();
    sessions.coordinator.messages[1] = { text: pointer('builder'), created: 60 };

    const checklist = checkOpenCodeRun({ summaries: flow, sessions, busy });

    expect(failedChecks(checklist)).toEqual([
      "coordinator's session got pointers for coordinator only",
      'coordinator got one pointer per batch (2 batches)',
    ]);
  });
  it('fails a session with more pointers than batches', () => {
    const sessions = passingSessions();
    sessions.builder.messages.push({ text: pointer('builder'), created: 90 });

    const checklist = checkOpenCodeRun({ summaries: flow, sessions, busy });

    expect(failedChecks(checklist)).toEqual(['builder got one pointer per batch (3 batches)']);
  });
  it('fails a session with fewer pointers than batches', () => {
    const sessions = passingSessions();
    sessions.builder.messages.pop();

    const checklist = checkOpenCodeRun({ summaries: flow, sessions, busy });

    expect(failedChecks(checklist)).toEqual(['builder got one pointer per batch (3 batches)']);
  });
  it('fails the busy case when the pointer came before the turn ended', () => {
    const checklist = checkOpenCodeRun({
      summaries: flow,
      sessions: passingSessions(),
      busy: { ...busy, turnEnds: [3, 40] },
    });

    expect(failedChecks(checklist)).toEqual([
      "the busy builder's pointer came only after its turn ended",
    ]);
  });
  it('fails the busy case when no pointer came after the note', () => {
    const sessions = passingSessions();
    sessions.builder.messages = sessions.builder.messages.filter((message) => message.created < 5);

    const checklist = checkOpenCodeRun({ summaries: flow, sessions, busy });

    expect(failedChecks(checklist)).toContain(
      "the busy builder's pointer came only after its turn ended",
    );
  });
  it('ignores a pointer sent before the note when it judges the busy case', () => {
    const sessions = passingSessions();
    sessions.builder.messages.splice(1, 0, { text: pointer('builder'), created: 2 });

    const checklist = checkOpenCodeRun({
      summaries: flow,
      sessions,
      busy: { ...busy, turnEnds: [3, 11, 40] },
    });

    expect(failedChecks(checklist)).toEqual(['builder got one pointer per batch (3 batches)']);
  });
  it('fails the busy case when the builder was not listed active at the send', () => {
    const checklist = checkOpenCodeRun({
      summaries: flow,
      sessions: passingSessions(),
      busy: { ...busy, builderListedActive: false },
    });

    expect(failedChecks(checklist)).toEqual([
      'the script sent its note while the builder was listed active',
    ]);
  });
  it('fails a run whose result was not acknowledged', () => {
    const summaries = flow.map((message) =>
      message.kind === 'result' ? { ...message, state: 'read' } : message,
    );

    const checklist = checkOpenCodeRun({ summaries, sessions: passingSessions(), busy });

    expect(failedChecks(checklist)).toEqual(['coordinator acknowledged the result']);
  });
});

describe('The end of an OpenCode wake run', () => {
  const sessions = ['ses_c', 'ses_b'];
  const acknowledged = flow;

  it('is over once the result is acknowledged, both sessions idle and the conversation quiet', () => {
    expect(
      openCodeRunIsOver({
        summaries: acknowledged,
        quietMilliseconds: 30_000,
        active: new Set(),
        sessions,
      }),
    ).toBe(true);
  });
  it.each([
    ['a session still runs', { active: new Set(['ses_b']) }],
    ['the conversation changed under 30 s ago', { quietMilliseconds: 29_999 }],
    ['the result is not acknowledged', { summaries: flow.slice(0, 4) }],
  ])('is not over while %s', (_case, change) => {
    const state = {
      summaries: acknowledged,
      quietMilliseconds: 30_000,
      active: new Set<string>(),
      sessions,
      ...change,
    };

    expect(openCodeRunIsOver(state)).toBe(false);
  });
});

describe("An OpenCode session's messages", () => {
  it('reads the text of each user message with its time, and each end of a turn, oldest first', () => {
    const answer = {
      data: [
        { id: 'msg_3', type: 'idle', time: { created: 25 } },
        { id: 'msg_2', type: 'user', time: { created: 20 }, text: 'second', files: [] },
        { id: 'msg_1', type: 'assistant', time: { created: 15 }, content: [] },
        { id: 'msg_0', type: 'user', time: { created: 10 }, text: 'first' },
      ],
    };

    expect(
      sessionMessagesOf({
        data: [...answer.data, { id: 'msg_4', type: 'idle', time: { created: 30 } }],
      }),
    ).toEqual({
      user: [
        { text: 'first', created: 10 },
        { text: 'second', created: 20 },
      ],
      turnEnds: [25, 30],
    });
  });
  it.each([
    ['an answer that is not an object', 'x'],
    ['no data list', { data: {} }],
  ])('refuses %s', (_case, answer) => {
    expect(() => sessionMessagesOf(answer)).toThrow('not a list of messages');
  });
});

describe('The run configuration', () => {
  it('declares the wake and each agent with its configuration file and the skill folders', () => {
    const toml = composeWakeRunToml({
      wake: 'opencode',
      agents: [
        { name: 'coordinator', harness: 'opencode', mcpConfig: '/run/c/opencode.json' },
        { name: 'builder', harness: 'opencode', mcpConfig: '/run/b "x"/opencode.json' },
      ],
      skillFolders: ['/run/c/.agents/skills'],
    });

    expect(toml).toBe(
      [
        'version = 1',
        '',
        '[daemon]',
        'wake = "opencode"',
        '',
        '[[agent]]',
        'name = "coordinator"',
        'harness = "opencode"',
        'mcp_config = "/run/c/opencode.json"',
        '',
        '[[agent]]',
        'name = "builder"',
        'harness = "opencode"',
        'mcp_config = "/run/b \\"x\\"/opencode.json"',
        '',
        '[skill]',
        'install = ["/run/c/.agents/skills"]',
        '',
      ].join('\n'),
    );
  });
});

describe('An OpenCode entry that apply wrote for the opencode wake', () => {
  const entry = (ripple: unknown) => ({ $schema: 'x', mcp: { servers: { ripple } } });

  it('holds only its type, URL and token', () => {
    expect(
      holdsOnlyTheToken(
        entry({ type: 'remote', url: 'u', headers: { Authorization: 'Bearer t' } }),
      ),
    ).toBe(true);
  });
  it.each([
    [
      'a header more',
      { type: 'remote', url: 'u', headers: { Authorization: 'a', 'Ripple-Herdr-Pane': 'p' } },
    ],
    [
      'a key more',
      { type: 'remote', url: 'u', headers: { Authorization: 'a' }, headersHelper: 'x' },
    ],
    ['no entry', undefined],
  ])('holds something else with %s', (_case, ripple) => {
    expect(holdsOnlyTheToken(entry(ripple))).toBe(false);
  });
});

describe('Reading a process environment', () => {
  const command = '/bin/opencode serve --service HOME=/run/home XDG_STATE_HOME=/run/state TERM=x';

  it.each([
    ['HOME', true],
    ['XDG_STATE_HOME', true],
    ['STATE_HOME', false],
    ['RIPPLE_TOKEN', false],
    ['serve', false],
  ])('says whether it names %s', (name, named) => {
    expect(environmentNames(command, name)).toBe(named);
  });
});

describe("The operator's OpenCode files", () => {
  it('names each file that changed, appeared or went away', () => {
    expect(filesChanged({ a: '1', b: '2', c: '3' }, { a: '1', b: '9', d: '4' }).toSorted()).toEqual(
      ['b', 'c', 'd'],
    );
  });
  it('names nothing when every file hashes the same', () => {
    expect(filesChanged({ a: '1' }, { a: '1' })).toEqual([]);
  });
});

describe('The install of the run', () => {
  const sums = ['a1  opencode-linux-x64.zip', 'b2  opencode-darwin-arm64.zip', ''].join('\n');

  it('finds the hash the release lists for its zip, and none for another file', () => {
    expect([listedHash(sums, 'opencode-darwin-arm64.zip'), listedHash(sums, 'other.zip')]).toEqual([
      'b2',
      undefined,
    ]);
  });
  it.each([
    ['its hash and version', 'b2', 'opencode v2.5.1', [true, true]],
    ['another hash', 'c3', 'opencode v2.5.1', [false, true]],
    ['another version', 'b2', 'opencode v2.4.1', [true, false]],
  ])('checks a zip with %s', (_case, zipHash, reported, met) => {
    const checks = installChecks({
      zipHash,
      listed: listedHash(sums, 'opencode-darwin-arm64.zip'),
      reported,
      version: '2.5.1',
    });

    expect(Object.values(checks)).toEqual(met);
  });
});

describe("The operator's OpenCode folders", () => {
  it.each([
    ['the default folders', {}, '/home/ada/.config/opencode', '/home/ada/.local/state/opencode'],
    [
      'the XDG folders',
      { XDG_CONFIG_HOME: '/c', XDG_STATE_HOME: '/s' },
      '/c/opencode',
      '/s/opencode',
    ],
    [
      'empty XDG folders as unset',
      { XDG_CONFIG_HOME: '', XDG_STATE_HOME: '' },
      '/home/ada/.config/opencode',
      '/home/ada/.local/state/opencode',
    ],
  ])('are %s', (_case, environment, config, state) => {
    expect(operatorOpenCodeFolders('/home/ada', environment)).toEqual({ config, state });
  });
});

describe('Reading a run', () => {
  it('finds the first session a transcript names, or none', () => {
    const transcript = '{"type":"x","sessionID":"ses_d93a_1"}\n{"sessionID":"ses_other"}';

    expect([sessionIdIn(transcript), sessionIdIn('{"type":"x"}')]).toEqual([
      'ses_d93a_1',
      undefined,
    ]);
  });
  it.each([
    ['ripple serve --config x --wake opencode', true],
    ['ripple serve --wake=opencode', true],
    ['ripple serve --config x WAKE=--wake', false],
    ['ripple serve --wakeful', false],
  ])('says whether %s has a --wake flag', (command, named) => {
    expect(hasWakeFlag(command)).toBe(named);
  });
  it('keeps the listing lines that name the run folder, in a command or an environment', () => {
    const listing = [' 1 /bin/a HOME=/run/home', ' 2 /run/bin/b', ' 3 /bin/c HOME=/other'].join(
      '\n',
    );

    expect(linesNaming(listing, '/run')).toEqual([' 1 /bin/a HOME=/run/home', ' 2 /run/bin/b']);
  });
  it('hides each token without its prefix and the service password', () => {
    expect(secretsOf(['rpl_abc', 'rpl_def'], 'pw')).toEqual(['abc', 'def', 'pw']);
    expect(secretsOf(['rpl_abc'], undefined)).toEqual(['abc']);
  });
});

describe('The isolation of a process of the run', () => {
  const run = { variables: { HOME: '/run/home', XDG_STATE_HOME: '/run/state' }, ceiling: '/run' };
  const isolated =
    '/bin/x serve HOME=/run/home XDG_STATE_HOME=/run/state GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_CEILING_DIRECTORIES=/run';

  it('holds for a process with every variable of the run', () => {
    expect(isolatedFrom(isolated, run)).toBe(true);
  });
  it.each([
    ["the operator's HOME", isolated.replace('HOME=/run/home', 'HOME=/home/ada')],
    ['no git ceiling', isolated.replace(' GIT_CEILING_DIRECTORIES=/run', '')],
    [
      "the operator's git configuration",
      isolated.replace('GIT_CONFIG_GLOBAL=/dev/null', 'GIT_CONFIG_GLOBAL=/home/ada/.gitconfig'),
    ],
    ['a RIPPLE_TOKEN', `${isolated} RIPPLE_TOKEN=x`],
    ['a HERDR_PANE_ID', `${isolated} HERDR_PANE_ID=w1:p2`],
    ['a HERDR_SOCKET_PATH', `${isolated} HERDR_SOCKET_PATH=/run/herdr.sock`],
    ["the system's git configuration", isolated.replace(' GIT_CONFIG_NOSYSTEM=1', '')],
  ])('fails for a process with %s', (_case, command) => {
    expect(isolatedFrom(command, run)).toBe(false);
  });
});

describe('The outcome of a run', () => {
  it.each([
    ['every check met, nothing left', false, true, false, true],
    ['a timeout', true, true, false, false],
    ['a check missed', false, false, false, false],
    ['a process left behind', false, true, true, false],
  ])('passes with %s: %p', (_case, timedOut, met, leftBehind, passed) => {
    expect(runPassed({ timedOut, checklist: { check: met }, leftBehind })).toBe(passed);
  });
});

describe('What a run leaves behind', () => {
  const clean = { processes: 0, changedFiles: 0, samePid: true, secretFiles: 0 };

  it('leaves nothing behind with no process, no changed file, the same pid and no secret', () => {
    expect(leavesSomethingBehind(clean)).toBe(false);
  });
  it.each([
    ['a process that names the run folder', { processes: 1 }],
    ["one of the operator's files changed", { changedFiles: 1 }],
    ["another pid in the operator's service file", { samePid: false }],
    ['a file of the run folder that still holds a secret', { secretFiles: 1 }],
  ])('leaves something behind with %s', (_case, change) => {
    expect(leavesSomethingBehind({ ...clean, ...change })).toBe(true);
  });
  it('counts the files that hold any of the secrets, each once', () => {
    const files = ['token abc here', 'nothing', 'pw and abc', 'xyz'].map((text) =>
      new TextEncoder().encode(text),
    );

    expect(secretFileCount(files, ['abc', 'pw'])).toBe(2);
    expect(secretFileCount(files, [])).toBe(0);
  });
});

describe("The run's own service port", () => {
  it.each([
    ['the port the run gave it', 'http://127.0.0.1:7600', true],
    ["OpenCode's default port", 'http://127.0.0.1:49374', false],
    ['another port than the one the run gave it', 'http://127.0.0.1:7601', false],
  ])('is checked for a service file on %s', (_case, url, checked) => {
    expect(listensOnItsOwnPort(url, { given: 7600, opencodeDefault: 49_374 })).toBe(checked);
  });
  it("fails the own-port check when the run gave it OpenCode's default port", () => {
    expect(
      listensOnItsOwnPort('http://127.0.0.1:49374', { given: 49_374, opencodeDefault: 49_374 }),
    ).toBe(false);
  });
});
