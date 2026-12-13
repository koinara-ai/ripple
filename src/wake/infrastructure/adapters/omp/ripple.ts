// Ripple's OMP extension (ADR 0043). OMP loads this one file from its extensions folder, where
// `ripple wake install omp` writes it, so it imports nothing: no Ripple code, no package, no alias.
// While no turn runs it holds the daemon's `news` request (ADR 0044) with the session's own
// RIPPLE_TOKEN, and when the session is idle with nothing pending it sends the pointer.
//
// The pure core (`step`) takes plain inputs and returns commands; the shell at the bottom maps
// OMP's events to inputs and runs the commands. The parser reads the daemon's answers.

// ---------------------------------------------------------------------------------------------
// Duplicated from Ripple, each pinned by a unit test against its source.

// The same as `agentNameFormat` (src/messaging/domain/value-objects/AgentName.ts).
export const agentNamePattern = /^[a-z]([a-z0-9-]{0,30}[a-z0-9])?$/;

type Count = { unread: number; other: number };

// The same text as `NewsPointer.textFor` (src/wake/infrastructure/NewsPointer.ts), for a count
// with at least one of its numbers above zero.
export const pointerText = (agent: string, { unread }: Count): string =>
  unread > 0
    ? `<ripple>${unread} new ${unread === 1 ? 'message' : 'messages'} for ${agent}. Call the ripple wait tool.</ripple>`
    : `<ripple>news for ${agent}. Call the ripple wait tool.</ripple>`;

// ---------------------------------------------------------------------------------------------
// The core.

const defaultPort = 7475;
const firstWaitMs = 1000;
const longestWaitMs = 30_000;
// A request that stayed open this long proves the daemon well: the next wait starts at 1 s again.
const steadyMs = 30_000;
// How often a kept count is checked again while the session is between turns but not ready.
const recheckMs = 1000;

type Settings = { token: string; port: number };

export type Checks = { idle: boolean; approvals: boolean; planReview: boolean };

// The `news` tool's answers, already parsed (ADR 0044).
export type Answer =
  | { kind: 'news'; count: Count }
  | { kind: 'empty' }
  | { kind: 'replaced' }
  | { kind: 'stop' };

// The refusals the extension can meet: it never sends a request without a token.
const refusalCodes = ['token_invalid', 'wake_not_bound'] as const;

export type Cause =
  | 'unreachable'
  | 'redirect'
  | 'unreadable'
  | 'name_invalid'
  | (typeof refusalCodes)[number]
  | 'refused';

export type Input =
  | {
      type: 'session_start';
      agent: string;
      env: Readonly<Record<string, string | undefined>>;
      now: number;
    }
  | { type: 'agent_start' }
  | { type: 'agent_end'; checks: Checks; now: number }
  | { type: 'session_switch'; checks: Checks; now: number }
  | { type: 'session_branch'; checks: Checks; now: number }
  | { type: 'session_shutdown' }
  | { type: 'named'; generation: number; name: string }
  | { type: 'answer'; generation: number; answer: Answer; checks: Checks; now: number }
  | { type: 'failed'; generation: number; cause: Cause; now: number }
  | { type: 'retry_due'; now: number }
  | { type: 'recheck_due'; checks: Checks; now: number }
  | { type: 'send_failed'; now: number };

type Timer = 'retry' | 'recheck';

// The shell's `schedule` replaces a timer of the same name, and its `cancel` of a timer that is
// not live does nothing, so the core emits both freely.
export type Command =
  | { type: 'open'; generation: number; askName: boolean }
  | { type: 'close'; generation: number }
  | { type: 'send'; text: string }
  | { type: 'log'; line: string }
  | { type: 'schedule'; timer: Timer; ms: number }
  | { type: 'cancel'; timer: Timer };

export type State = {
  // `off`: a subagent, a session without a usable address, or one that shut down.
  phase: 'waiting' | 'on' | 'off';
  settings: Settings | undefined;
  turn: boolean;
  generation: number;
  open: boolean;
  openedAt: number;
  name: string | undefined;
  kept: Count | undefined;
  failures: number;
  // A retry is scheduled: only it, or a session event, opens the next request.
  retrying: boolean;
  // A pointer was sent: the end of the turn it starts opens the next request, not the send.
  pointerSent: boolean;
  logged: Cause | undefined;
  sendFailureLogged: boolean;
};

export const initialState: State = {
  phase: 'waiting',
  settings: undefined,
  turn: false,
  generation: 0,
  // Stryker disable next-line BooleanLiteral: no input reads it before session_start opens the first request, which sets it
  open: false,
  openedAt: 0,
  name: undefined,
  kept: undefined,
  failures: 0,
  retrying: false,
  pointerSent: false,
  logged: undefined,
  sendFailureLogged: false,
};

// Fixed lines: no daemon text, no token, nothing from the environment.
export const lines = {
  tokenUnset: 'ripple wake: RIPPLE_TOKEN is not set, so this session is not woken.',
  portInvalid:
    'ripple wake: RIPPLE_PORT is not a port from 1 to 65535, so this session is not woken.',
  recovered: 'ripple wake: the Ripple daemon answers again.',
  sendFailed: 'ripple wake: OMP did not take the pointer; it is dropped.',
  causes: {
    unreachable: 'ripple wake: cannot reach the Ripple daemon; retrying.',
    redirect: "ripple wake: the daemon's port answered with a redirect, never followed; retrying.",
    unreadable: "ripple wake: the daemon's answer was not readable; retrying.",
    name_invalid: 'ripple wake: the agents tool gave no valid agent name; retrying.',
    token_invalid: "ripple wake: Ripple refused this session's token (token_invalid); retrying.",
    wake_not_bound:
      'ripple wake: the daemon does not run the in-session wake (wake_not_bound); add "in-session" to its wake list. Retrying.',
    refused: 'ripple wake: Ripple refused the news request; retrying.',
  } satisfies Record<Cause, string>,
} as const;

// The session's own address of the daemon, as the plugin's MCP entry takes it (ADR 0030); the
// host is always 127.0.0.1.
export const settingsFrom = (
  env: Readonly<Record<string, string | undefined>>,
): Settings | 'token_unset' | 'port_invalid' => {
  const token = env.RIPPLE_TOKEN;
  // What the daemon reads as a bearer token: printable, no space.
  if (token === undefined || !/^[\x21-\x7e]+$/.test(token)) {
    return 'token_unset';
  }
  const port = env.RIPPLE_PORT ?? '';
  if (port === '') {
    return { token, port: defaultPort };
  }
  return /^[1-9][0-9]{0,4}$/.test(port) && Number(port) <= 65535
    ? { token, port: Number(port) }
    : 'port_invalid';
};

export const waitAfter = (failures: number): number =>
  Math.min(firstWaitMs * 2 ** Math.max(0, failures - 1), longestWaitMs);

const isReady = ({ idle, approvals, planReview }: Checks) => idle && !approvals && !planReview;

type Step = { state: State; commands: Command[] };

const add = ({ state, commands }: Step, ...more: Command[]): Step => ({
  state,
  commands: [...commands, ...more],
});

const withState = (step: Step, change: Partial<State>): Step => ({
  state: { ...step.state, ...change },
  commands: step.commands,
});

const open = (step: Step, now: number): Step => {
  const generation = step.state.generation + 1;
  return add(
    withState(step, { generation, open: true, openedAt: now }),
    { type: 'cancel', timer: 'retry' },
    { type: 'open', generation, askName: step.state.name === undefined },
  );
};

const close = (step: Step): Step =>
  step.state.open
    ? add(withState(step, { open: false }), { type: 'close', generation: step.state.generation })
    : step;

// The one rule for asking: a request opens only between turns, with no count kept (the daemon
// cleared its pending mark for that count, so holding another request would only answer the same
// news again), no retry waiting, and no pointer sent since the last end of a turn (a request opened
// after a send would be aborted by the turn the pointer starts, and a pointer answered in that
// instant is lost, ADR 0044). So no input sequence opens twice without an end of a turn, a session
// event or a backoff wait between the two.
const openWhenFree = (step: Step, now: number): Step => {
  const { open: isOpen, turn, kept, retrying, pointerSent } = step.state;
  return isOpen || turn || kept !== undefined || retrying || pointerSent ? step : open(step, now);
};

const logRecovery = (step: Step): Step =>
  step.state.logged === undefined
    ? step
    : add(withState(step, { logged: undefined }), { type: 'log', line: lines.recovered });

// A failure, an empty answer, a daemon stop or a pointer OMP refused: ask again through the
// backoff, never at once.
const backOff = (step: Step, now: number): Step => {
  const steady = now - step.state.openedAt >= steadyMs;
  const failures = (steady ? 0 : step.state.failures) + 1;
  return add(withState(step, { failures, retrying: true }), {
    type: 'schedule',
    timer: 'retry',
    ms: waitAfter(failures),
  });
};

// News the daemon answered is sent once, when the session is ready, or dropped only at shutdown or
// by a failed send: a kept count leaves the state only here (sent), at `session_shutdown`, or when
// a newer count replaces it. Every caller offers it between turns; while the session is not ready
// then, it is checked again.
const offerKept = (step: Step, checks: Checks): Step => {
  const { kept, name } = step.state;
  // Stryker disable next-line ConditionalExpression: a request reaches news only after its named set the name (the shell asks agents first), as the walk assumes
  if (kept === undefined || name === undefined) {
    return step;
  }
  if (!isReady(checks)) {
    return add(step, { type: 'schedule', timer: 'recheck', ms: recheckMs });
  }
  return add(
    withState(step, { kept: undefined, pointerSent: true }),
    { type: 'cancel', timer: 'recheck' },
    { type: 'send', text: pointerText(name, kept) },
  );
};

const takeAnswer = (step: Step, input: InputOf<'answer'>): Step => {
  const { answer, checks, now } = input;
  const closed = logRecovery(withState(step, { open: false }));
  switch (answer.kind) {
    case 'replaced':
      // A newer request for this agent holds now: nothing to open or send.
      return closed;
    case 'empty':
    case 'stop':
      return backOff(closed, now);
    case 'news':
      return openWhenFree(offerKept(withState(closed, { kept: answer.count }), checks), now);
  }
};

const takeFailure = (step: Step, { cause, now }: InputOf<'failed'>): Step => {
  const closed = withState(step, { open: false, logged: cause });
  const logged =
    step.state.logged === cause ? closed : add(closed, { type: 'log', line: lines.causes[cause] });
  return backOff(logged, now);
};

const start = (input: InputOf<'session_start'>): Step => {
  if (input.agent !== 'main') {
    // OMP binds every extension to every subagent session too: only the main session asks.
    return { state: { ...initialState, phase: 'off' }, commands: [] };
  }
  const settings = settingsFrom(input.env);
  if (typeof settings === 'string') {
    const line = settings === 'token_unset' ? lines.tokenUnset : lines.portInvalid;
    return { state: { ...initialState, phase: 'off' }, commands: [{ type: 'log', line }] };
  }
  return open({ state: { ...initialState, phase: 'on', settings }, commands: [] }, input.now);
};

// A late answer from a request already closed. Only news counts: the daemon cleared its pending
// mark when it answered, so the count is kept in place of any earlier one, and offered at once when
// no turn runs, since no end of a turn may come.
const keepLateNews = (step: Step, input: InputOf<'answer'>): Step => {
  if (input.answer.kind !== 'news') {
    return step;
  }
  const kept = withState(step, { kept: input.answer.count });
  return kept.state.turn ? kept : openWhenFree(offerKept(kept, input.checks), input.now);
};

const isCurrent = (state: State, generation: number) =>
  state.open && generation === state.generation;

// A changed session drops the old request and starts afresh between turns: OMP abandons an open run
// at a switch and sends no `agent_end` for it (its session/agent-session-events.ts), so no turn runs
// any more, no retry or pointer holds the next request back, and a count kept during the abandoned
// turn is offered at once. A late `agent_end` of that run finds the new request open. A branch
// keeps the run (its modes/rpc/rpc-mode.ts: "Branch and fork switch files in-process without
// detaching a run"), so a branch reopens only between turns.
const reopen = (step: Step, checks: Checks, now: number): Step =>
  openWhenFree(
    offerKept(withState(close(step), { turn: false, pointerSent: false, retrying: false }), checks),
    now,
  );

type InputOf<Type extends Input['type']> = Extract<Input, { type: Type }>;

// What each input does to a session that asks for news.
const handlers: { [Type in Input['type']]: (step: Step, input: InputOf<Type>) => Step } = {
  session_start: (step) => step,
  agent_start: (step) => close(withState(step, { turn: true })),
  // The end of a turn a pointer started proves OMP took it: the backoff starts again at 1 s.
  agent_end: (step, { checks, now }) => {
    const failures = step.state.pointerSent ? 0 : step.state.failures;
    const ended = withState(step, { turn: false, pointerSent: false, failures });
    return openWhenFree(offerKept(ended, checks), now);
  },
  session_switch: (step, { checks, now }) => reopen(step, checks, now),
  session_branch: (step, { checks, now }) => (step.state.turn ? step : reopen(step, checks, now)),
  session_shutdown: (step) =>
    withState(
      add(close(step), { type: 'cancel', timer: 'retry' }, { type: 'cancel', timer: 'recheck' }),
      { phase: 'off', kept: undefined },
    ),
  // Every request of the session asks as the same agent, so any of them may name it.
  named: (step, { name }) => withState(step, { name }),
  answer: (step, input) =>
    isCurrent(step.state, input.generation) ? takeAnswer(step, input) : keepLateNews(step, input),
  failed: (step, input) =>
    isCurrent(step.state, input.generation) ? takeFailure(step, input) : step,
  retry_due: (step, { now }) => openWhenFree(withState(step, { retrying: false }), now),
  // A recheck exists only while a count is kept; one that falls due without it does nothing.
  recheck_due: (step, { checks, now }) =>
    step.state.turn || step.state.kept === undefined
      ? step
      : openWhenFree(offerKept(step, checks), now),
  // A pointer OMP refused started no turn: the backoff opens the next request. OMP settles a send
  // only after the run it started, so a rejection that comes once a turn ran, or after the end of
  // that turn, is about a pointer OMP did take: it changes nothing.
  send_failed: (step, { now }) => {
    if (!step.state.pointerSent || step.state.turn) {
      return step;
    }
    const unsent = withState(step, { pointerSent: false });
    const logged = step.state.sendFailureLogged
      ? unsent
      : add(withState(unsent, { sendFailureLogged: true }), {
          type: 'log',
          line: lines.sendFailed,
        });
    return backOff(logged, now);
  },
};

// One input in, the next state and the commands out. Plain values only. Its invariants, checked
// over every input sequence up to a bounded length by its tests:
// - one request at most: no open while one is open, unless a close comes first;
// - between turns, a session that asks keeps something going: a request open, a retry scheduled,
//   a count kept or a pointer just sent, unless its last answer said a newer request took over;
// - no pointer is sent while a turn runs, and a send is the last command of its step;
// - no two opens without an end of a turn, a session event or a retry falling due between them;
// - nothing after `session_shutdown`.
export const step = (state: State, input: Input): Step => {
  const unchanged: Step = { state, commands: [] };
  if (state.phase === 'waiting') {
    return input.type === 'session_start' ? start(input) : unchanged;
  }
  if (state.phase !== 'on') {
    return unchanged;
  }
  const handle = handlers[input.type] as (step: Step, input: Input) => Step;
  return handle(unchanged, input);
};

// ---------------------------------------------------------------------------------------------
// The parser: the daemon's answer is untrusted text, read into plain values or refused.

// The largest answer read; past it the answer is unreadable. `news` and `agents` answers are far
// smaller.
const bodyCapBytes = 64 * 1024;

type Failure = { failure: Cause };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Stryker disable BlockStatement: an empty catch returns undefined too
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
// Stryker restore BlockStatement

// The one JSON-RPC message of a body: plain JSON, or one Server-Sent Event of type `message`,
// as the daemon's stateless endpoint answers a 2025-era call.
export const rpcMessage = (contentType: string | null, body: string): unknown => {
  if (!contentType?.toLowerCase().startsWith('text/event-stream')) {
    return parseJson(body);
  }
  const events = body
    .split(/\r?\n\r?\n/)
    .map((block) => block.split(/\r?\n/).filter((line) => line !== '' && !line.startsWith(':')))
    .filter((fields) => fields.length > 0);
  const [only, ...others] = events;
  if (only === undefined || others.length > 0) {
    return undefined;
  }
  const kinds = only.filter((line) => line.startsWith('event:'));
  if (kinds.some((line) => line.slice(6).trim() !== 'message')) {
    return undefined;
  }
  // The space after `data:` is left in: JSON reads past it, and an event with no data is empty.
  const payloadLines = only.filter((line) => line.startsWith('data:')).map((line) => line.slice(5));
  return parseJson(payloadLines.join('\n'));
};

const refusal = (code: unknown): Failure => ({
  failure: refusalCodes.find((known) => known === code) ?? 'refused',
});

const unreadable: Failure = { failure: 'unreadable' };

// A tool's structured answer, out of a JSON-RPC message: a refusal keeps only its code.
const toolAnswer = (message: unknown): Record<string, unknown> | Failure => {
  if (!isRecord(message) || message.jsonrpc !== '2.0') {
    return unreadable;
  }
  if ('error' in message) {
    const { error } = message;
    return refusal(isRecord(error) && isRecord(error.data) ? error.data.code : undefined);
  }
  const { result } = message;
  if (!isRecord(result) || !Array.isArray(result.content) || result.content.length !== 1) {
    return unreadable;
  }
  const [content] = result.content;
  if (!isRecord(content) || content.type !== 'text' || typeof content.text !== 'string') {
    return unreadable;
  }
  const answer = parseJson(content.text);
  if (result.isError === true) {
    return refusal(isRecord(answer) && isRecord(answer.error) ? answer.error.code : undefined);
  }
  return isRecord(answer) ? answer : unreadable;
};

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

// The `news` tool's answer (ADR 0044). Unknown extra fields are ignored (ADR 0019).
export const readNews = (contentType: string | null, body: string): Answer | Failure => {
  const answer = toolAnswer(rpcMessage(contentType, body));
  if ('failure' in answer) {
    return answer as Failure;
  }
  const { news, replaced } = answer;
  if (typeof replaced !== 'boolean') {
    return unreadable;
  }
  if (news === null) {
    return { kind: replaced ? 'replaced' : 'stop' };
  }
  if (replaced || !isRecord(news) || !isCount(news.unread) || !isCount(news.other)) {
    return unreadable;
  }
  const count = { unread: news.unread, other: news.other };
  return count.unread === 0 && count.other === 0 ? { kind: 'empty' } : { kind: 'news', count };
};

// The `agents` tool's `you`: this session's own agent name.
export const readName = (contentType: string | null, body: string): string | Failure => {
  const answer = toolAnswer(rpcMessage(contentType, body));
  if ('failure' in answer) {
    return answer as Failure;
  }
  return typeof answer.you === 'string' && agentNamePattern.test(answer.you)
    ? answer.you
    : { failure: 'name_invalid' };
};

// ---------------------------------------------------------------------------------------------
// The transport: one 2025-era `tools/call` POST to the daemon's /mcp, which serves both protocol
// eras statelessly (ADR 0003), so no session and no initialize: the daemon's own handler answered
// it as one Server-Sent Event when this was written.

type Reply = { contentType: string | null; body: string };

const aborted: unique symbol = Symbol();

// The hint headers the plugin's MCP entry sends (ADR 0030), from the same variables, so these
// calls neither clear nor change another wake route's hint (ADR 0022).
export const hintHeaders = (env: Readonly<Record<string, string | undefined>>) => ({
  'Ripple-Herdr-Pane': env.HERDR_PANE_ID ?? '',
  'Ripple-Herdr-Socket': env.HERDR_SOCKET_PATH ?? '',
  'Ripple-Claude-Code-Socket': env.CLAUDE_CODE_MESSAGING_SOCKET ?? '',
});

const readCapped = async (response: Response): Promise<string | undefined> => {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return '';
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength;
    if (size > bodyCapBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(chunk.value);
  }
  // Stryker disable BlockStatement: an empty catch returns undefined too
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    return undefined;
  }
  // Stryker restore BlockStatement
};

export const callTool = async (
  settings: Settings,
  tool: 'agents' | 'news',
  env: Readonly<Record<string, string | undefined>>,
  signal: AbortSignal,
): Promise<Reply | Failure | typeof aborted> => {
  try {
    const response = await fetch(`http://127.0.0.1:${settings.port}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${settings.token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-11-25',
        ...hintHeaders(env),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        // Each call is an exchange of its own over a stateless endpoint, so one id serves.
        id: 1,
        method: 'tools/call',
        params: { name: tool, arguments: {} },
      }),
      signal,
      // A redirect would carry the token elsewhere: it is a failure, never followed.
      redirect: 'manual',
      // Bun's fetch honours proxy variables even for 127.0.0.1: the daemon is reached directly.
      proxy: false,
      // A new connection each time: a reused one stays with whoever accepted it.
      keepalive: false,
      // Never printed, whatever BUN_CONFIG_VERBOSE_FETCH says: the request carries the token.
      verbose: false,
      // The request is held until news: Bun's idle timeout would end it as an error.
      timeout: false,
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      return { failure: 'redirect' };
    }
    const body = await readCapped(response);
    return body === undefined
      ? unreadable
      : { contentType: response.headers.get('content-type'), body };
  } catch {
    return signal.aborted ? aborted : { failure: 'unreachable' };
  }
};

// ---------------------------------------------------------------------------------------------
// The shell: OMP's events in, the core's commands run. Only the OMP surface it uses is declared.

export type OmpContext = {
  isIdle(): boolean;
  getPendingToolApprovals(): readonly unknown[];
  getPendingPlanReview(): unknown;
  agent?: { kind: string } | undefined;
};

export type OmpApi = {
  on(event: string, handler: (event: unknown, context: OmpContext) => void): void;
  sendUserMessage(text: string): Promise<void>;
  logger: { warn(message: string): void };
};

// Runs `due` after `ms`, and gives the function that cancels it.
type Schedule = (due: () => void, ms: number) => () => void;

type ShellOptions = {
  env: Readonly<Record<string, string | undefined>>;
  now: () => number;
  schedule: Schedule;
};

export const scheduleWithTimers: Schedule = (due, ms) => {
  const timer = setTimeout(due, ms);
  return () => clearTimeout(timer);
};

// Reads an OMP call, or its fallback when it throws: the extension never ends the user's OMP
// process, and never lets core and shell disagree.
const readOr = <Value>(read: () => Value, fallback: Value): Value => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

const isFailure = (value: unknown): value is Failure => isRecord(value) && 'failure' in value;

export const startShell = (pi: OmpApi, { env, now, schedule }: ShellOptions): void => {
  let state = initialState;
  let context: OmpContext | undefined;
  // Stryker disable next-line ArrayDeclaration: a stray first entry is no input, and phase waiting ignores it
  const queue: Input[] = [];
  let running = false;
  const requests = new Map<number, AbortController>();
  const timers = new Map<Timer, () => void>();

  // Each check is read on its own, so one that throws reads as "not ready" alone. The context is
  // set by the event that started the session, before any input reaches the core.
  // Stryker disable OptionalChaining,BooleanLiteral: the context is set before any check runs, so its absence is never read
  const checks = (): Checks => ({
    idle: readOr(() => context?.isIdle() ?? false, false),
    approvals: readOr(() => (context?.getPendingToolApprovals().length ?? 0) > 0, true),
    planReview: readOr(() => context?.getPendingPlanReview() !== undefined, true),
  });
  // Stryker restore OptionalChaining,BooleanLiteral

  // Inputs run one at a time, in order, even when a command raises an event (a send that starts
  // a turn at once), so a close never runs before the open it closes. A command that throws
  // stops only itself.
  const dispatch = (input: Input): void => {
    queue.push(input);
    // Stryker disable next-line ConditionalExpression,BlockStatement,BooleanLiteral: no command follows a send in its step (the walk's invariant), so no command raises an event before its step's commands end; the guard keeps that true for later command orders
    if (running) {
      return;
    }
    // Stryker disable next-line BooleanLiteral: as above
    running = true;
    try {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        const result = step(state, next);
        state = result.state;
        for (const command of result.commands) {
          readOr(() => run(command), undefined);
        }
      }
    } finally {
      running = false;
    }
  };

  // One tool call read into a value, a failure, or nothing once aborted.
  const call = async <Value>(
    tool: 'agents' | 'news',
    read: (contentType: string | null, body: string) => Value | Failure,
    signal: AbortSignal,
  ): Promise<Value | Failure | undefined> => {
    // A request opens only once the session started with a usable address.
    const settings = state.settings as Settings;
    const reply = await callTool(settings, tool, env, signal);
    // Stryker disable next-line ConditionalExpression,BlockStatement: an aborted call belongs to a closed request, whose every later input the core ignores
    if (reply === aborted) {
      return undefined;
    }
    return 'failure' in reply ? reply : read(reply.contentType, reply.body);
  };

  // Each request ends in one input: an answer, a failure, or nothing once aborted.
  const request = async (generation: number, askName: boolean, signal: AbortSignal) => {
    const fail = (cause: Cause) => dispatch({ type: 'failed', generation, cause, now: now() });
    if (askName) {
      const name = await call('agents', readName, signal);
      if (isFailure(name)) {
        fail(name.failure);
        return;
      }
      // Stryker disable next-line ConditionalExpression,BlockStatement: a named of nothing keeps the name unset, and the news call after it sees the same abort
      if (name === undefined) {
        return;
      }
      dispatch({ type: 'named', generation, name });
    }
    const answer = await call('news', readNews, signal);
    if (isFailure(answer)) {
      fail(answer.failure);
      return;
    }
    // Stryker disable next-line ConditionalExpression,BlockStatement: an aborted answer belongs to a closed request, whose every later input the core ignores
    if (answer === undefined) {
      return;
    }
    dispatch({ type: 'answer', generation, answer, checks: checks(), now: now() });
  };

  const send = (text: string) => {
    const failedToSend = () => dispatch({ type: 'send_failed', now: now() });
    try {
      pi.sendUserMessage(text).catch(failedToSend);
    } catch {
      failedToSend();
    }
  };

  const run = (command: Command): void => {
    switch (command.type) {
      case 'open': {
        const { generation, askName } = command;
        const controller = new AbortController();
        requests.set(generation, controller);
        // Stryker disable ArrowFunction,ObjectLiteral,StringLiteral: no path makes request reject: callTool catches, the readers are pure and dispatch steps a pure core
        const failOnReject = () =>
          dispatch({ type: 'failed', generation, cause: 'unreadable', now: now() });
        // Stryker restore ArrowFunction,ObjectLiteral,StringLiteral
        // Stryker disable next-line ArrowFunction: a finished request's entry is never looked up again: the core closes only the request it holds open
        const forget = () => requests.delete(generation);
        request(generation, askName, controller.signal).catch(failOnReject).finally(forget);
        return;
      }
      case 'close':
        // Stryker disable next-line OptionalChaining,CallExpression: the core closes only the request it holds open, whose entry is there until it finishes
        requests.get(command.generation)?.abort();
        // Stryker disable next-line CallExpression: as above
        requests.delete(command.generation);
        return;
      case 'send':
        send(command.text);
        return;
      case 'log':
        pi.logger.warn(command.line);
        return;
      case 'schedule': {
        timers.get(command.timer)?.();
        const timer = command.timer;
        timers.set(
          timer,
          schedule(() => {
            // Stryker disable next-line CallExpression: a fired timer's cancel cancels nothing
            timers.delete(timer);
            dispatch(
              timer === 'retry'
                ? { type: 'retry_due', now: now() }
                : { type: 'recheck_due', checks: checks(), now: now() },
            );
          }, command.ms),
        );
        return;
      }
      case 'cancel':
        // Stryker disable next-line OptionalChaining: a cancel of a timer never scheduled throws inside readOr, which run's caller wraps, and changes nothing
        timers.get(command.timer)?.();
        // Stryker disable next-line CallExpression: a cancelled timer's cancel cancels nothing
        timers.delete(command.timer);
        return;
    }
  };

  const on = (event: string, toInput: (payload: unknown) => Input | undefined) =>
    pi.on(event, (payload, eventContext) => {
      context = eventContext;
      const input = readOr(() => toInput(payload), undefined);
      // Stryker disable next-line ConditionalExpression: a dispatch of nothing runs no input, since the queue stops at undefined
      if (input !== undefined) {
        dispatch(input);
      }
    });
  // Stryker disable next-line OptionalChaining,StringLiteral: any kind but "main" turns the session off, and a missing identity throws inside readOr, which starts nothing
  const agentKind = () => context?.agent?.kind ?? 'unknown';
  on('session_start', () => ({ type: 'session_start', agent: agentKind(), env, now: now() }));
  on('agent_start', () => ({ type: 'agent_start' }));
  // An `agent_end` with `willContinue` is no turn end: OMP has a continuation scheduled, or waits
  // on background work that resumes the run, and a final `agent_end` follows.
  on('agent_end', (payload) =>
    isRecord(payload) && payload.willContinue === true
      ? undefined
      : { type: 'agent_end', checks: checks(), now: now() },
  );
  on('session_switch', () => ({ type: 'session_switch', checks: checks(), now: now() }));
  on('session_branch', () => ({ type: 'session_branch', checks: checks(), now: now() }));
  on('session_shutdown', () => ({ type: 'session_shutdown' }));
};

// The extension's clock: a monotonic count of milliseconds.
export const realClock = () => performance.now();

// biome-ignore lint/style/noDefaultExport: OMP loads an extension module's default export (its extensions/loader.ts, 19.4.11).
export default function ripple(pi: OmpApi): void {
  startShell(pi, { env: process.env, now: realClock, schedule: scheduleWithTimers });
}
