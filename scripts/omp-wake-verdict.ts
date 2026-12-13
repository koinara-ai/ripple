// The rules of the OMP wake run (issue #297, ADR 0043), pure: a prompt on OMP's RPC wire, what the
// run reads back from a session's stamped transcript, whether an agent is idle by OMP's own signal,
// the isolation a session must have before anything is sent, the run's checklist and when it is
// over. The ripple.toml and the flow's four messages come from the OpenCode run's modules.

import { checkFlow } from './real-run-conversation';
import type { RunMessage } from './run-helpers';

// One prompt command of OMP's RPC wire, as a line for the session's stdin.
export const ompPromptLine = (id: string, message: string): string =>
  `${JSON.stringify({ id, type: 'prompt', message })}\n`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// A message's text: a string, or its text parts joined.
const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .filter(isRecord)
          .filter((part) => part.type === 'text' && typeof part.text === 'string')
          .map((part) => String(part.text))
          .join('')
      : '';

// A turn is one run: OMP's RPC wire reports every stopped model loop as an `agent_end`, flagged
// `isTerminal: false` while the run goes on (its loop-end-wire.ts), so a run starts at the first
// `agent_start` after a terminal end and ends at the next terminal `agent_end`.
const runsOf = (frames: { at: number; frame: Record<string, unknown> }[]) => {
  const turnStarts: number[] = [];
  const turnEnds: number[] = [];
  for (const { at, frame } of frames) {
    const running = turnStarts.length > turnEnds.length;
    if (frame.type === 'agent_start' && !running) {
      turnStarts.push(at);
    }
    if (frame.type === 'agent_end' && frame.isTerminal !== false && running) {
      turnEnds.push(at);
    }
  }
  return { turnStarts, turnEnds };
};

export type OmpSession = {
  user: { text: string; created: number }[];
  turnStarts: number[];
  turnEnds: number[];
  // The end of each tool call: OMP runs a Ripple tool as a shell command, so the first one of a
  // turn a pointer started is its call to wait.
  toolEnds: number[];
};

// A session's user messages and turn starts and ends, from its stamped RPC transcript, in order.
// A line that is not a stamped JSON frame is skipped: OMP may print other text on stdout.
// The RPC frames of a stamped transcript, each with the time the run read it. A line that is not
// a stamped JSON frame is skipped: OMP may print other text on stdout.
const framesOf = (stamped: string) =>
  stamped
    .split('\n')
    .map(parse)
    .filter(isRecord)
    .flatMap((entry) => {
      const frame = typeof entry.line === 'string' ? parse(entry.line) : undefined;
      return isRecord(frame) && typeof entry.at === 'number' ? [{ at: entry.at, frame }] : [];
    });

// Whether a session's RPC wire said it is ready.
export const isRpcReady = (stamped: string): boolean =>
  framesOf(stamped).some(({ frame }) => frame.type === 'ready');

export const ompSessionOf = (stamped: string): OmpSession => {
  const frames = framesOf(stamped);
  const at = (type: string) => frames.filter(({ frame }) => frame.type === type).map((f) => f.at);
  return {
    user: frames
      .filter(({ frame }) => frame.type === 'message_end' && isRecord(frame.message))
      .filter(({ frame }) => isRecord(frame.message) && frame.message.role === 'user')
      .map(({ at: created, frame }) => ({
        text: textOf(isRecord(frame.message) ? frame.message.content : undefined),
        created,
      })),
    ...runsOf(frames),
    toolEnds: at('tool_execution_end'),
  };
};

// Whether the session is idle at a time, by OMP's own signal: it has ended as many turns as it
// started, and started at least one (the setup prompt's).
export const idleAt = (session: OmpSession, time: number): boolean => {
  const started = session.turnStarts.filter((start) => start <= time).length;
  const ended = session.turnEnds.filter((end) => end <= time).length;
  return started > 0 && ended >= started;
};

// Whether the busy note can go now: the builder works on a turn its first pointer started, and its
// first tool call of that turn, its wait, has returned, so the note stays unread until the turn
// ends and gets its own pointer.
export const readyForBusyNote = (session: OmpSession, now: number): boolean => {
  const pointer = session.user.find((message) => message.text.startsWith('<ripple>'));
  return (
    pointer !== undefined &&
    !idleAt(session, now) &&
    session.toolEnds.some((end) => end >= pointer.created && end <= now)
  );
};

// What isolates a session of the run, checked on the environment it is started with, before
// anything is sent: the harness's own HOME (an isolated install, logged in, never the operator's),
// its OMP daemon folder inside the run, each XDG folder inside the run or unset, its own token and
// the run's port, and no other wake path's variable.
export const isolationProblems = (
  environment: Record<string, string | undefined>,
  run: { folder: string; port: number; home: string; daemonFolder: string },
): string[] => {
  const inside = (value: string | undefined) => value?.startsWith(`${run.folder}/`) ?? false;
  const xdg = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'];
  const otherWakes = ['HERDR_PANE_ID', 'HERDR_SOCKET_PATH', 'CLAUDE_CODE_MESSAGING_SOCKET'];
  return [
    ...(environment.HOME === run.home ? [] : ["HOME is not the harness's own"]),
    ...(environment.OMP_DAEMON_DIR === run.daemonFolder && inside(run.daemonFolder)
      ? []
      : ["OMP_DAEMON_DIR is not the session's own folder in the run"]),
    ...xdg
      .filter((name) => environment[name] !== undefined && !inside(environment[name]))
      .map((name) => `${name} is set outside the run folder`),
    ...(environment.RIPPLE_TOKEN ? [] : ['RIPPLE_TOKEN is not set']),
    ...(environment.RIPPLE_PORT === String(run.port) ? [] : [`RIPPLE_PORT is not ${run.port}`]),
    ...(environment.RIPPLE_DATA_DIR === undefined ? [] : ['RIPPLE_DATA_DIR is set']),
    ...otherWakes
      .filter((name) => environment[name] !== undefined)
      .map((name) => `${name} is set: another wake path`),
  ];
};

const pointerPattern =
  /^<ripple>(?:\d+ new messages? for|news for) ([a-z][a-z0-9-]*)\. Call the ripple wait tool\.<\/ripple>$/;

// The idle stretch that announces a message, by the number of turns started before it: news sent
// while the agent is idle by OMP's own signal is announced in that stretch, and news sent while it
// works in the stretch after that turn, unless the agent read it before the turn ended (its own
// `wait` took it, so nothing is left to announce). None for news read in its turn.
const announcingStretch = (session: OmpSession, message: RunMessage): number | undefined => {
  const sentAt = Date.parse(message.sent_at);
  const stretch = session.turnStarts.filter((start) => start <= sentAt).length;
  if (idleAt(session, sentAt)) {
    return stretch;
  }
  const turnEnd = session.turnEnds.find((end) => end > sentAt);
  const readAt = message.read_at === undefined ? undefined : Date.parse(message.read_at);
  return readAt !== undefined && turnEnd !== undefined && readAt < turnEnd ? undefined : stretch;
};

// The checks of one session: its setup prompt and nothing but pointers, each for its own agent and
// each starting a turn of an idle session, and one pointer per idle stretch that news reached:
// messages of one stretch share its pointer.
export const ompSessionChecks = (
  agent: string,
  { session, setupPrompt }: { session: OmpSession; setupPrompt: string },
  summaries: RunMessage[],
): Record<string, boolean> => {
  const pointers = session.user.filter((message) => pointerPattern.test(message.text));
  const others = session.user.filter((message) => !pointerPattern.test(message.text));
  const stretches = new Set(
    summaries
      .filter((message) => message.to === agent)
      .map((message) => announcingStretch(session, message))
      .filter((stretch) => stretch !== undefined),
  );
  // A pointer starts a turn of an idle session when it is the first user message of its turn: a
  // turn starts only once the one before it ended (runsOf), so the session was idle just before.
  const startsAnIdleTurn = (pointer: OmpSession['user'][number]) => {
    const start = session.turnStarts.filter((each) => each <= pointer.created).at(-1);
    return (
      start !== undefined && session.user.find((message) => message.created >= start) === pointer
    );
  };
  return {
    [`${agent}'s session got its setup prompt and nothing else but pointers`]:
      others.length === 1 && others[0]?.text === setupPrompt,
    [`${agent}'s session got pointers for ${agent} only`]: pointers.every(
      (message) => pointerPattern.exec(message.text)?.[1] === agent,
    ),
    [`${agent} got one pointer per idle stretch that news reached (${stretches.size})`]:
      pointers.length === stretches.size,
    [`every pointer of ${agent}'s session started a turn while the session was idle`]:
      pointers.every(startsAnIdleTurn),
  };
};

type RunSession = { session: OmpSession; setupPrompt: string };

// The run's checklist: the four-message flow and its acknowledged result, the busy case by OMP's
// own signal (the note sent while the builder worked, and no pointer for it before that turn
// ended), and each session's own checks.
export const checkOmpRun = (run: {
  summaries: RunMessage[];
  sessions: { coordinator: RunSession; builder: RunSession };
  busyNote: { id: string; sentAt: number } | undefined;
}): Record<string, boolean> => {
  const { summaries, sessions, busyNote } = run;
  const builder = sessions.builder.session;
  const turnEnd = builder.turnEnds.find((end) => busyNote !== undefined && end > busyNote.sentAt);
  const firstPointer = builder.user.find(
    (message) =>
      busyNote !== undefined &&
      message.created >= busyNote.sentAt &&
      pointerPattern.test(message.text),
  );
  return {
    ...checkFlow(summaries),
    'coordinator acknowledged the result': summaries.some(
      (message) =>
        message.kind === 'result' &&
        message.from === 'builder' &&
        message.to === 'coordinator' &&
        message.state === 'acknowledged',
    ),
    "the script sent its busy note while the builder worked, by OMP's signal":
      busyNote !== undefined && !idleAt(builder, busyNote.sentAt),
    'the builder got no pointer before the turn it worked on when the busy note came ended':
      busyNote !== undefined &&
      turnEnd !== undefined &&
      (firstPointer === undefined || firstPointer.created >= turnEnd),
    ...ompSessionChecks('coordinator', sessions.coordinator, summaries),
    ...ompSessionChecks('builder', sessions.builder, summaries),
  };
};

// The one pid `lsof -t` printed for a port: none, several or a malformed one fails the run, so a
// check of that process's command line never passes on an empty one.
export const singlePid = (lsofOutput: string): number => {
  const lines = lsofOutput.split('\n').filter((line) => line.trim() !== '');
  const [pid] = lines;
  if (lines.length !== 1 || pid === undefined || !/^[1-9][0-9]*$/.test(pid.trim())) {
    throw new Error(`expected one process listening, lsof printed ${JSON.stringify(lsofOutput)}`);
  }
  return Number(pid.trim());
};

// Whether every installed extension is the source file, byte for byte, and one was installed.
export const extensionsMatch = (installed: string[], source: string): boolean =>
  installed.length > 0 && installed.every((text) => text === source);

// Whether a command line from `ps -E` names a RIPPLE_* or HERDR_* variable of its environment.
export const namesRippleOrHerdrVariable = (command: string): boolean =>
  /(^|\s)(RIPPLE|HERDR)_[A-Z_]*=/.test(command);

// The model of OMP's default role, from its config.yml.
export const modelIn = (configuration: string): string =>
  /^\s*default:\s*(\S+)\s*$/m.exec(configuration)?.[1] ?? 'unknown';

// The run is over once the busy note and the result are acknowledged, neither agent works, and the
// conversation has not changed for 30 s: a reply sent after the acknowledgement belongs in the
// evidence too.
export const ompRunIsOver = (run: {
  summaries: RunMessage[];
  busyNote: string | undefined;
  sessions: OmpSession[];
  now: number;
  quietMilliseconds: number;
}): boolean => {
  const acknowledged = (matches: (message: RunMessage) => boolean) =>
    run.summaries.some((message) => matches(message) && message.state === 'acknowledged');
  return (
    run.busyNote !== undefined &&
    acknowledged((message) => message.id === run.busyNote) &&
    acknowledged((message) => message.kind === 'result') &&
    run.quietMilliseconds >= 30_000 &&
    run.sessions.every((session) => idleAt(session, run.now))
  );
};

// Whether a ripple.toml's daemon wakes through `in-session` and nothing else.
export const wakesOnlyInSession = (toml: string): boolean => {
  const wakes = [...toml.matchAll(/^wake\s*=\s*(.+)$/gm)].map((match) => match[1]?.trim());
  return wakes.length === 1 && (wakes[0] === '"in-session"' || wakes[0] === '["in-session"]');
};
