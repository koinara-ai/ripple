// The rules of the OpenCode wake run (issue #296, ADR 0037), pure: its configuration, what it
// reads back from OpenCode's API, when it is over, and what it must have shown to pass. Nothing
// here is OpenCode's but the shape of its message list, so the OMP run can reuse the rest.

import { checkFlow, type MessageSummary } from './real-run-conversation';
import { quoteForToml } from './real-run-setup';
import { secretOf } from './redaction';

export type RunAgent = { name: string; harness: string; mcpConfig: string };

// The run's ripple.toml: its one wake path, each agent with the file apply writes, and the skill.
export const composeWakeRunToml = (run: {
  wake: string;
  agents: RunAgent[];
  skillFolders: string[];
}): string =>
  [
    'version = 1',
    '',
    '[daemon]',
    `wake = ${quoteForToml(run.wake)}`,
    '',
    ...run.agents.flatMap((agent) => [
      '[[agent]]',
      `name = ${quoteForToml(agent.name)}`,
      `harness = ${quoteForToml(agent.harness)}`,
      `mcp_config = ${quoteForToml(agent.mcpConfig)}`,
      '',
    ]),
    '[skill]',
    `install = [${run.skillFolders.map(quoteForToml).join(', ')}]`,
    '',
  ].join('\n');

export type UserMessage = { text: string; created: number };

// What the run reads from a session: its user messages, and when each of its turns ended (the
// `idle` mark OpenCode writes at the end of a turn), both by the service's own clock.

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A session's messages from OpenCode's GET /api/session/:id/message, oldest first, each user
// message with its text at the top level (OpenCode 2.5.1's Session.Message.User).
export const sessionMessagesOf = (answer: unknown) => {
  const entries = isRecord(answer) ? answer.data : undefined;
  if (!Array.isArray(entries)) {
    throw new Error('the session answer is not a list of messages');
  }
  const messages = entries
    .filter(isRecord)
    .map((message) => ({
      type: message.type,
      text: typeof message.text === 'string' ? message.text : '',
      created: isRecord(message.time) ? Number(message.time.created) : 0,
    }))
    .toSorted((first, second) => first.created - second.created);
  return {
    user: messages
      .filter((message) => message.type === 'user')
      .map(({ text, created }): UserMessage => ({ text, created })),
    turnEnds: messages.filter((message) => message.type === 'idle').map(({ created }) => created),
  };
};

const pointerPattern =
  /^<ripple>(?:\d+ new messages? for|news for) ([a-z][a-z0-9_-]*)\. Call the ripple wait tool\.<\/ripple>$/;

// The agent a pointer names, or none for any other text.
const pointerAgent = (text: string): string | undefined => pointerPattern.exec(text)?.[1];

export type RunSession = { setupPrompt: string; messages: UserMessage[] };
export type RunSessions = { coordinator: RunSession; builder: RunSession };

// The busy case: when Ripple stored the script's note, whether the builder's session was listed
// active then, and when each of its turns ended, by the service's clock.
export type BusyCase = { noteSentAt: number; builderListedActive: boolean; turnEnds: number[] };

const sessionChecks = (agent: string, session: RunSession, batches: number) => {
  const pointers = session.messages.filter((message) => pointerAgent(message.text) !== undefined);
  const others = session.messages.filter((message) => pointerAgent(message.text) === undefined);
  return {
    [`${agent}'s session got its setup prompt and nothing else but pointers`]:
      others.length === 1 && others[0]?.text === session.setupPrompt,
    [`${agent}'s session got pointers for ${agent} only`]: pointers.every(
      (message) => pointerAgent(message.text) === agent,
    ),
    [`${agent} got one pointer per batch (${batches} batches)`]:
      pointers.filter((message) => pointerAgent(message.text) === agent).length === batches,
  };
};

// A batch is one send to an agent made once it was idle, and the busy case counts as one: so each
// message an agent received is one batch, and gets one pointer.
const batchesFor = (summaries: MessageSummary[], agent: string) =>
  summaries.filter((message) => message.to === agent).length;

export const checkOpenCodeRun = (run: {
  summaries: MessageSummary[];
  sessions: RunSessions;
  busy: BusyCase;
}): Record<string, boolean> => {
  const firstPointer = run.sessions.builder.messages.find(
    (message) => pointerAgent(message.text) !== undefined && message.created > run.busy.noteSentAt,
  );
  const turnEnd = run.busy.turnEnds.find((time) => time > run.busy.noteSentAt);
  return {
    ...checkFlow(run.summaries),
    'coordinator acknowledged the result': run.summaries.some(
      (message) =>
        message.kind === 'result' &&
        message.from === 'builder' &&
        message.to === 'coordinator' &&
        message.state === 'acknowledged',
    ),
    'the script sent its note while the builder was listed active': run.busy.builderListedActive,
    "the busy builder's pointer came only after its turn ended":
      firstPointer !== undefined && turnEnd !== undefined && turnEnd <= firstPointer.created,
    ...sessionChecks(
      'coordinator',
      run.sessions.coordinator,
      batchesFor(run.summaries, 'coordinator'),
    ),
    ...sessionChecks('builder', run.sessions.builder, batchesFor(run.summaries, 'builder')),
  };
};

// The run is over once the result is acknowledged, no session of the run is running, and the
// conversation has not changed for 30 s: a reply sent after the acknowledgement belongs in the
// evidence too.
export const openCodeRunIsOver = (state: {
  summaries: MessageSummary[];
  quietMilliseconds: number;
  active: ReadonlySet<string>;
  sessions: string[];
}): boolean =>
  state.summaries.some(
    (message) => message.kind === 'result' && message.state === 'acknowledged',
  ) &&
  state.quietMilliseconds >= 30_000 &&
  state.sessions.every((session) => !state.active.has(session));

// Whether a process's command line from `ps -E` names a variable of its environment.
export const environmentNames = (command: string, name: string): boolean =>
  command.split(/\s+/).some((word) => word.startsWith(`${name}=`));

// The files, by path, whose hash differs between two readings, or that only one holds.
export const filesChanged = (
  before: Record<string, string>,
  after: Record<string, string>,
): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (path) => before[path] !== after[path],
  );

// Whether an opencode.json's ripple entry holds its type, URL and token and nothing else: what
// apply writes when the only wake path is opencode, which adds nothing (ADR 0037).
export const holdsOnlyTheToken = (configuration: unknown): boolean => {
  const mcp = isRecord(configuration) ? configuration.mcp : undefined;
  const servers = isRecord(mcp) ? mcp.servers : undefined;
  const entry = isRecord(servers) ? servers.ripple : undefined;
  return (
    isRecord(entry) &&
    isRecord(entry.headers) &&
    Object.keys(entry).toSorted().join() === 'headers,type,url' &&
    Object.keys(entry.headers).join() === 'Authorization'
  );
};

// The hash the release's SHA256SUMS lists for a file, if it lists one.
export const listedHash = (sums: string, file: string): string | undefined =>
  sums
    .split('\n')
    .find((line) => line.endsWith(` ${file}`))
    ?.split(' ')[0];

// The install of the run, checked: its zip against the release's sums, and its version.
export const installChecks = (install: {
  zipHash: string;
  listed: string | undefined;
  reported: string;
  version: string;
}): Record<string, boolean> => ({
  [`the zip's SHA-256 is the release's (${install.zipHash})`]: install.listed === install.zipHash,
  [`the binary reports ${install.reported}`]: install.reported === `opencode v${install.version}`,
});

// The operator's own OpenCode configuration and state folders, as OpenCode finds them.
export const operatorOpenCodeFolders = (
  home: string,
  environment: Record<string, string | undefined>,
) => ({
  config: `${environment.XDG_CONFIG_HOME || `${home}/.config`}/opencode`,
  state: `${environment.XDG_STATE_HOME || `${home}/.local/state`}/opencode`,
});

// The first session id an `opencode run --format json` transcript names, or none yet.
export const sessionIdIn = (transcript: string): string | undefined =>
  /"sessionID":"(ses_[0-9A-Za-z_]+)"/.exec(transcript)?.[1];

// Whether a command line has a --wake flag, as a word of its own or as --wake=<value>.
export const hasWakeFlag = (command: string): boolean =>
  command.split(/\s+/).some((word) => word === '--wake' || word.startsWith('--wake='));

// What isolates a process of the run from the operator's setup, read from its `ps -E` line: the
// run's HOME and XDG folders, git without the operator's configuration and stopped at the run
// folder, and no RIPPLE_* or HERDR_* variable.
export const isolatedFrom = (
  command: string,
  run: { variables: Record<string, string>; ceiling: string },
): boolean => {
  const words = command.split(/\s+/);
  const expected = [
    ...Object.entries(run.variables).map(([name, value]) => `${name}=${value}`),
    'GIT_CONFIG_GLOBAL=/dev/null',
    'GIT_CONFIG_NOSYSTEM=1',
    `GIT_CEILING_DIRECTORIES=${run.ceiling}`,
  ];
  return (
    expected.every((word) => words.includes(word)) &&
    !words.some((word) => /^(RIPPLE|HERDR)_[A-Z_]*=/.test(word))
  );
};

// The lines of a `ps -axEww` listing that name a folder, in their command or their environment.
export const linesNaming = (listing: string, folder: string): string[] =>
  listing.split('\n').filter((line) => line.includes(folder));

// The secrets the evidence must not show: each token without its prefix, and the service's password.
export const secretsOf = (tokens: string[], password: string | undefined): string[] => [
  ...tokens.map(secretOf),
  ...(password === undefined ? [] : [password]),
];

// A run passes when it ended on its own with every check met, and left nothing behind.
export const runPassed = (run: {
  timedOut: boolean;
  checklist: Record<string, boolean>;
  leftBehind: boolean;
}): boolean => !run.timedOut && !run.leftBehind && Object.values(run.checklist).every(Boolean);

// What a run leaves behind: a process that names its folder, one of the operator's OpenCode files
// changed, another pid in the operator's service file, or a file of the run folder that still holds
// a token or the service's password.
export const leavesSomethingBehind = (after: {
  processes: number;
  changedFiles: number;
  samePid: boolean;
  secretFiles: number;
}): boolean =>
  after.processes > 0 || after.changedFiles > 0 || !after.samePid || after.secretFiles > 0;

// How many files hold any of the secrets: searched in memory, never on a command line, which any
// user of the machine can read.
export const secretFileCount = (files: Uint8Array[], secrets: string[]): number =>
  files.filter((bytes) => secrets.some((secret) => Buffer.from(bytes).includes(secret))).length;

// Whether the run's service listens, by its service file, on the port the run gave it, and that
// port is not OpenCode's default one, which the operator's own service holds.
export const listensOnItsOwnPort = (
  url: string,
  ports: { given: number; opencodeDefault: number },
): boolean => {
  const port = new URL(url).port;
  return port === String(ports.given) && port !== String(ports.opencodeDefault);
};
