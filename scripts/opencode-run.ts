// The real run of waking through OpenCode (issue #296, ADR 0037): a coordinator and a builder, each
// an OpenCode session in its own workspace, both on one shared OpenCode service, wired to a daemon
// that wakes through OpenCode only. The script sends each agent one setup prompt; every later turn
// begins with a pointer Ripple queued through the service's API. Its rules are in
// scripts/opencode-verdict.ts; its evidence is docs/evidence/opencode-wake/.
//
// Isolation: the install of OpenCode v2.5.1 under <harnesses>/opencode/bin, checked against the
// release's SHA256SUMS; a run folder of mode 0700 under <harnesses>/opencode/runs with its own HOME
// and every XDG folder, which the service, its clients and the daemon share, with git isolated and
// stopped at the run folder, and no RIPPLE_* or HERDR_* variable. Each precondition is asserted
// before anything is sent, and recorded. The run's secrets (the agents' tokens, the service's
// password, the link to the operator's login) are removed at its end.

import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { $ } from 'bun';
import { Maybe } from '@/shared/domain/Maybe';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { FetchOpenCodeClient } from '@/wake/infrastructure/adapters/opencode/FetchOpenCodeClient';
import type { OpenCodeService } from '@/wake/infrastructure/adapters/opencode/OpenCodeClient';
import { version as rippleVersion } from '../package.json' with { type: 'json' };
import { harnessEnvironment } from './harness-environment';
import {
  finishSession,
  openCodeLoginIn,
  openCodeSharedEnvironment,
  openCodeSharedRunCommand,
  type Session,
  sessionGraceMilliseconds,
  startSession,
  stopSession,
} from './headless-harnesses';
import { stopProcessesUnder } from './herdr';
import { LiveProcesses, stopOnInterruption } from './live-processes';
import {
  checkOpenCodeRun,
  composeWakeRunToml,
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
} from './opencode-verdict';
import { gitIsolation, run, runOrThrow } from './processes';
import { type MessageSummary, messagesMarkdown } from './real-run-conversation';
import { prepareWorkspace, task } from './real-run-preparation';
import { findToken } from './real-run-setup';
import { redactRun, runPlacesOf } from './redaction';
import { callTool, connect, rippleEnvironment, startDaemon } from './ripple-daemon';

export type OpenCodeRunOptions = {
  root: string;
  binary: string;
  harnessesRoot: string;
  home: string;
  model: string;
};

const version = '2.5.1';
const pollMilliseconds = 2_000;
// OpenCode's own default port for its service, which the operator's service holds.
const operatorServicePort = 49_374;

const builderPrompt = `You are the agent "builder" in Ripple, and your coordinator is the agent "coordinator".
Load the ripple skill and follow it, except that you never wait for news in a loop: you end your turn instead.
1. Now call the ripple inbox tool once. Then run the shell command \`sleep 30\`, and end your turn.
2. From then on, each of your turns begins with a line from Ripple telling you to call the ripple wait tool: call it then, and handle what it brings.
3. A note from the agent "script" is a check of this run: acknowledge it and do nothing else for it.
4. Your coordinator will hand you a task in a note: do it in this directory. When the task leaves a decision to the coordinator, ask it with a question reply to the handover note, then end your turn. When the answer arrives, finish the task and send a result reply to the handover note with its evidence: the files you changed, the test command you ran and its output. Then end your turn.`;

// Never holds the pointer's own form, or the session would show a pointer the script typed.
const coordinatorPrompt = `You are the agent "coordinator" in Ripple, and your builder is the agent "builder".
Load the ripple skill and follow it, except that you never wait for news in a loop: you end your turn instead.
1. Now hand the builder this task in one note (with an idempotency key), word for word, adding nothing: ${task}
   Keep the policy for accented letters to yourself until the builder asks: it is the builder's question to ask. Then end your turn.
2. From then on, each of your turns begins with a line from Ripple telling you to call the ripple wait tool: call it then, and handle what it brings.
3. Answer every question the builder asks with an answer reply. Policy for accented letters: transliterate them to plain ASCII (é becomes e, ñ becomes n). Then end your turn.
4. When the builder's result arrives, acknowledge it and end your turn. Edit no file yourself.`;

const scriptNote =
  'A check of this run, sent while you work: acknowledge this note and do nothing else for it.';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// The isolated install of phase 0, checked: its version, and its zip against the release's sums.
const findInstall = async (harnessesRoot: string) => {
  const folder = join(harnessesRoot, 'opencode');
  const binary = join(folder, 'bin', 'opencode');
  const zip = join(folder, 'download', 'opencode-darwin-arm64.zip');
  const sums = join(folder, 'download', 'SHA256SUMS');
  for (const path of [binary, zip, sums]) {
    if (!(await Bun.file(path).exists())) {
      throw new Error(
        `The OpenCode run needs OpenCode v${version} in ${folder}: opencode-darwin-arm64.zip and SHA256SUMS from its GitHub release in download/, and the zip's binary in bin/. Missing: ${path}`,
      );
    }
  }
  const zipHash = sha256(await Bun.file(zip).bytes());
  const listed = listedHash(await readFile(sums, 'utf8'), 'opencode-darwin-arm64.zip');
  const reported = (await runOrThrow([binary, '--version'])).stdout.trim();
  return { binary, zipHash, checks: installChecks({ zipHash, listed, reported, version }) };
};

// Every regular file under a folder, by its path, with its hash; nothing for a missing folder.
const hashTree = async (folder: string): Promise<Record<string, string>> => {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const hashes: Record<string, string> = {};
  for (const entry of entries.filter((each) => each.isFile())) {
    const path = join(entry.parentPath, entry.name);
    hashes[relative(folder, path)] = sha256(await Bun.file(path).bytes());
  }
  return hashes;
};

// The operator's own OpenCode configuration, state and login, and their service's pid: the run
// must leave them as they were.
const operatorOpenCode = async (home: string, environment: Record<string, string | undefined>) => {
  const { config, state } = operatorOpenCodeFolders(home, environment);
  const login = Bun.file(openCodeLoginIn(home, environment));
  const hashes = {
    ...Object.fromEntries(
      Object.entries(await hashTree(config)).map(([path, hash]) => [`config/${path}`, hash]),
    ),
    ...Object.fromEntries(
      Object.entries(await hashTree(state)).map(([path, hash]) => [`state/${path}`, hash]),
    ),
    ...((await login.exists()) ? { 'login/auth.json': sha256(await login.bytes()) } : {}),
  };
  const service = await Bun.file(join(state, 'service.json'))
    .json()
    .catch(() => ({}));
  return { hashes, pid: (service as { pid?: unknown }).pid };
};

const freePort = () => {
  const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => {} } });
  const { port } = listener;
  listener.stop(true);
  return port;
};

const commandOf = async (pid: number) =>
  (await run(['ps', '-E', '-ww', '-p', String(pid), '-o', 'command='])).stdout;

// Polls a condition until it holds, the run starts stopping, or the time is up.
const until = async (
  what: string,
  condition: () => Promise<boolean>,
  limits: { timeoutMs: number; live?: LiveProcesses },
) => {
  const deadline = performance.now() + limits.timeoutMs;
  while (performance.now() < deadline && !limits.live?.isStopping()) {
    if (await condition()) {
      return;
    }
    await Bun.sleep(pollMilliseconds);
  }
  throw new Error(`the run waited ${limits.timeoutMs / 1000} s for ${what}, or began stopping`);
};

type Evidence = {
  passed: boolean;
  timedOut: boolean;
  startedAt: string;
  finishedAt: string;
  versions: Record<string, string>;
  preconditions: Record<string, boolean>;
  duringFlow: Record<string, boolean>;
  configuration: string;
  checklist: Record<string, boolean>;
  summaries: MessageSummary[];
  sessions: RunSessions;
  sessionIds: { coordinator: string; builder: string };
  busy: { noteSentAt: number; turnEnds: number[] };
  afterStop: string[];
  commit: string;
};

const at = (time: number) => new Date(time).toISOString();

const pointerLines = (agent: string, id: string, sessions: RunSessions, which: keyof RunSessions) =>
  [
    `- ${agent}'s session \`${id}\`:`,
    ...sessions[which].messages.map(
      (message) =>
        `  - ${at(message.created)}: ${message.text === sessions[which].setupPrompt ? '(the setup prompt)' : `\`${message.text}\``}`,
    ),
  ].join('\n');

// Each row of the waking note's section 2.3, OpenCode column, with what covers it.
const stateTable = [
  '| State | Covered by |',
  '| --- | --- |',
  '| Idle | `The OpenCode notifier posts one pointer to an idle session, reading the count after every check`; this run: every pointer below went to an idle session |',
  '| Working (news mid-turn) | `The OpenCode notifier posts nothing to a running session, and posts the pointer when its turn ends`, `... checks again when a turn ends while the check that found it running is in flight`, the table `... runs one check per agent at a time`; this run: the busy case below |',
  "| Blocked (a person's dialog) | `... posts nothing while a permission is pending, and checks again when the turn ends`, `... posts nothing while a form is pending, ...`, `... keeps an agent pending that is blocked when its busy turn ends, until the next end`. In this run: Unverified, since the run allows every tool by configuration, so no dialog arises. Whether a session waiting on a permission is listed in `session.active` is Unverified (not measured); the adapter treats a pending permission or form as blocked either way |",
  "| Turn ended by a person's interrupt | `The OpenCode client's event stream subscribes to the three ends of a turn, and reports the subscription and each end` (`session.execution.interrupted`); this run: Unverified, nobody interrupted a turn |",
  '| Turn ended by an API error | the same client test (`session.execution.failed`); this run: Unverified, no turn failed |',
  '| Session started or resumed and left idle | the tests of `The OpenCode delivery hints` (its table); `Waking an idle agent through OpenCode wakes nobody whose latest tool call carried no session`; this run: each setup prompt makes its agent call a Ripple tool first |',
  "| Session ended or address stale | `The OpenCode client's service file calls nothing else when /api/info answers %s` (its stale-file row), `... sends nothing, password included, to a service whose pid is a process that has ended`, `... never trusts a stale file again, even once its pid is a live process of ours`, `The OpenCode notifier keeps an agent pending through a failed check, and posts at the next end of its turn`, `The OpenCode client fails with a cause that names the status %i and never the password` (its 404 row), `The OpenCode notifier logs a refused password once over several news` (logging once is shown for the 401 case only); this run: Unverified |",
  "| Daemon restart | Unverified: hints and pending agents live in memory (ADR 0037, Consequences), as Herdr's do; not tested |",
  '| Pointer ignored, session stops again | `The OpenCode notifier posts nothing more after its pointer, whatever the session reports`; this run: one pointer per batch |',
  '| News with no unread message | `NewsPointer` (`news for <agent>`, the existing tests); this run: Unverified, every news was a message |',
  '| News a `wait` took before the pointer lands | `The OpenCode notifier posts one pointer to an idle session, reading the count after every check` pins the count right before the post, and ADR 0009 is amended (ADR 0037); this run: Unverified, no wait raced a pointer |',
];

const composeReadme = (evidence: Evidence) =>
  [
    '# Real run: waking idle agents through OpenCode',
    '',
    `Run from ${evidence.startedAt} to ${evidence.finishedAt}, at commit \`${evidence.commit}\`. Outcome: **${evidence.passed ? 'passed' : 'failed'}**${evidence.timedOut ? ' (timed out)' : ''}.`,
    '',
    "A coordinator and a builder, each an OpenCode session in a workspace of its own, both on one shared OpenCode service, exchanged a handover, a question, an answer and a result through a daemon whose `ripple.toml` says `[daemon] wake = \"opencode\"`, all started by `RIPPLE_REAL_RUN_WAKE=opencode bun run real-run` (`scripts/real-run.ts`, `scripts/opencode-run.ts`). `ripple apply` registered both agents and wrote each workspace's `opencode.json`. The script created each session with OpenCode's own client (`opencode run`, without `--standalone`), which sends the setup prompt and ends when that turn ends; the session lives on in the service, and every later turn began with a pointer Ripple queued through the service's API.",
    '',
    '## Versions',
    '',
    ...Object.entries(evidence.versions).map(([name, value]) => `- ${name}: ${value}`),
    '',
    '## Isolation and preconditions, asserted before anything was sent',
    '',
    ...Object.entries(evidence.preconditions).map(
      ([check, met]) => `- [${met ? 'x' : ' '}] ${check}`,
    ),
    '',
    '## Isolation and state checked during the flow, each when it says',
    '',
    ...Object.entries(evidence.duringFlow).map(([check, met]) => `- [${met ? 'x' : ' '}] ${check}`),
    '',
    '## Configuration',
    '',
    '```toml',
    evidence.configuration.trimEnd(),
    '```',
    '',
    "Each workspace's `opencode.json`, as `ripple apply` wrote it: `mcp.servers.ripple` with `type: \"remote\"`, the daemon's URL and `Authorization: Bearer {redacted}`. The run's OpenCode configuration folder sets the model and allows every tool, so turns started through the API need no person.",
    '',
    '## The checklist',
    '',
    ...Object.entries(evidence.checklist).map(([check, met]) => `- [${met ? 'x' : ' '}] ${check}`),
    '',
    '| Sent at | Kind | From | To | State | Id |',
    '| --- | --- | --- | --- | --- | --- |',
    ...evidence.summaries.map(
      (message) =>
        `| ${message.sent_at} | ${message.kind} | ${message.from} | ${message.to} | ${message.state} | \`${message.id}\` |`,
    ),
    '',
    '## The pointers as received',
    '',
    "Every user message of each session, from OpenCode's `GET /api/session/:sessionID/message`, oldest first, at the service's clock:",
    '',
    pointerLines('coordinator', evidence.sessionIds.coordinator, evidence.sessions, 'coordinator'),
    pointerLines('builder', evidence.sessionIds.builder, evidence.sessions, 'builder'),
    '',
    '## The busy case',
    '',
    `Ripple stored the script's note at ${at(evidence.busy.noteSentAt)}, while \`GET /api/session/active\` listed the builder's session. The ends of the builder's turns, from the \`idle\` marks in its session's messages: ${evidence.busy.turnEnds.map(at).join(', ') || 'none'}. The first pointer of the builder's session after the note is above. Both clocks are servers' on one machine: Ripple's and OpenCode's.`,
    '',
    '## The state table',
    '',
    ...stateTable,
    '',
    '## After the run',
    '',
    ...evidence.afterStop.map((line) => `- ${line}`),
    '',
    '## Files',
    '',
    '- `messages.md`: every message, as `ripple inspect message` prints it.',
    '- `daemon.log`: the daemon log on stderr.',
    '',
    'Harness transcripts are never published: only the user messages above come from the sessions.',
    '',
  ].join('\n');

type Agents = { coordinator: string; builder: string };

// The run's folders, files, workspaces and configuration, before anything starts.
const prepare = async (options: OpenCodeRunOptions) => {
  const { root, binary, harnessesRoot, home, model } = options;
  const install = await findInstall(harnessesRoot);
  const stamp = new Date().toISOString().replaceAll(':', '-');
  const runDirectory = join(harnessesRoot, 'opencode', 'runs', `real-${stamp}`);
  const shared = openCodeSharedEnvironment(runDirectory);
  const workspaces: Agents = {
    coordinator: join(runDirectory, 'ws-coordinator'),
    builder: join(runDirectory, 'ws-builder'),
  };
  const dataDirectory = join(runDirectory, 'ripple-data');
  const operatorBefore = await operatorOpenCode(home, process.env);
  await $`bun run build`.cwd(root).quiet();
  await mkdir(runDirectory, { recursive: true, mode: 0o700 });
  await chmod(runDirectory, 0o700);
  for (const folder of [shared.HOME, shared.XDG_STATE_HOME, shared.XDG_CACHE_HOME, dataDirectory]) {
    await mkdir(folder, { recursive: true });
  }
  await chmod(dataDirectory, 0o700);
  // The model, and every tool allowed: a turn started through the API has no person to ask.
  await mkdir(join(shared.XDG_CONFIG_HOME, 'opencode'), { recursive: true });
  await writeFile(
    join(shared.XDG_CONFIG_HOME, 'opencode', 'opencode.json'),
    JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      model,
      permissions: [{ action: '*', resource: '*', effect: 'allow' }],
    }),
  );
  await prepareWorkspace(workspaces.coordinator);
  await prepareWorkspace(workspaces.builder);
  const configuration = composeWakeRunToml({
    wake: 'opencode',
    agents: (['coordinator', 'builder'] as const).map((name) => ({
      name,
      harness: 'opencode',
      mcpConfig: join(workspaces[name], 'opencode.json'),
    })),
    skillFolders: [
      join(workspaces.coordinator, '.agents', 'skills'),
      join(workspaces.builder, '.agents', 'skills'),
    ],
  });
  const configurationFile = join(runDirectory, 'ripple.toml');
  await writeFile(configurationFile, configuration);
  await runOrThrow([binary, 'config', 'check', '--config', configurationFile]);
  // Last, so a step that fails before it leaves no link to the operator's login behind.
  const loginLink = join(shared.XDG_DATA_HOME, 'opencode', 'auth.json');
  await mkdir(join(shared.XDG_DATA_HOME, 'opencode'), { recursive: true });
  await symlink(openCodeLoginIn(home, process.env), loginLink);
  return {
    ...options,
    install,
    runDirectory,
    shared,
    workspaces,
    dataDirectory,
    operatorBefore,
    configuration,
    configurationFile,
    serviceFile: join(shared.XDG_STATE_HOME, 'opencode', 'service.json'),
    // The one environment of the daemon and the service: the operator's allowlist (PATH, LANG, …),
    // the run's HOME and XDG folders, and git isolated and stopped at the run folder, as each
    // session's is; so no RIPPLE_* and no HERDR_* variable.
    base: harnessEnvironment(process.env, {
      ...shared,
      ...gitIsolation,
      GIT_CEILING_DIRECTORIES: runDirectory,
    }),
  };
};

type Prepared = Awaited<ReturnType<typeof prepare>>;

const tokenIn = async (workspace: string) =>
  findToken(JSON.parse(await readFile(join(workspace, 'opencode.json'), 'utf8')), 'opencode');

// The daemon, the agents apply registers and the script's own agent, and the shared service.
const serve = async (prepared: Prepared, live: LiveProcesses, stopService: () => Promise<void>) => {
  const { binary, dataDirectory, configurationFile, base, install, runDirectory } = prepared;
  const daemon = await startDaemon({
    binary,
    dataDirectory,
    live,
    args: ['--config', configurationFile],
    environment: base,
  });
  const operator = { ...base, ...rippleEnvironment(dataDirectory, daemon.port) };
  await runOrThrow([binary, 'apply', '--config', configurationFile], { environment: operator });
  const tokens = {
    coordinator: await tokenIn(prepared.workspaces.coordinator),
    builder: await tokenIn(prepared.workspaces.builder),
    script: (
      await runOrThrow([binary, 'agent', 'add', 'script'], { environment: operator })
    ).stdout.trim(),
  };
  const servicePort = freePort();
  const inRun = { environment: base, cwd: runDirectory };
  await runOrThrow([install.binary, 'service', 'set', 'port', String(servicePort)], inRun);
  live.track(stopService);
  await runOrThrow([install.binary, 'service', 'start'], inRun);
  const serviceFile = (await Bun.file(prepared.serviceFile).json()) as {
    url: string;
    pid: number;
    password?: string;
  };
  console.log(
    `opencode run: daemon on ${daemon.port}, service ${serviceFile.pid} on ${servicePort}`,
  );
  return { daemon, operator, tokens, serviceFile, servicePort };
};

type Served = Awaited<ReturnType<typeof serve>>;

const isolationOf = (prepared: Prepared) => ({
  variables: Object.fromEntries(
    ['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'].map((name) => [
      name,
      prepared.shared[name as keyof Prepared['shared']],
    ]),
  ),
  ceiling: prepared.runDirectory,
});

const isolationCheck = (name: string) =>
  `the ${name}'s environment: the run's HOME and XDG folders, git isolated and stopped at the run folder, no RIPPLE_* or HERDR_* variable`;

// Each precondition of the run, read from its files and from the processes themselves.
const assertPreconditions = async (prepared: Prepared, served: Served) => {
  const { configuration, install } = prepared;
  const daemonPid = Number(
    (await run(['lsof', '-t', `-iTCP:${served.daemon.port}`, '-sTCP:LISTEN'])).stdout.trim(),
  );
  const daemonCommand = await commandOf(daemonPid);
  const applied = await Promise.all(
    Object.values(prepared.workspaces).map(async (workspace) =>
      holdsOnlyTheToken(JSON.parse(await readFile(join(workspace, 'opencode.json'), 'utf8'))),
    ),
  );
  return {
    ...install.checks,
    [`the service answers GET /api/info with the pid its file names (${served.serviceFile.pid}), a live process of this user: the client refuses any other`]: true,
    [`the run's service listens, by its service file, on the port the run gave it, not OpenCode's default ${operatorServicePort}`]:
      listensOnItsOwnPort(served.serviceFile.url, {
        given: served.servicePort,
        opencodeDefault: operatorServicePort,
      }),
    [isolationCheck('daemon')]: isolatedFrom(daemonCommand, isolationOf(prepared)),
    [isolationCheck('service')]: isolatedFrom(
      await commandOf(served.serviceFile.pid),
      isolationOf(prepared),
    ),
    "each workspace's opencode.json holds only the entry's type, URL and Authorization header: apply added nothing for the wake":
      applied.every(Boolean),
    'the daemon binds the opencode wake only: its ripple.toml says wake = "opencode", and it has no --wake flag':
      configuration.includes('wake = "opencode"\n') && !hasWakeFlag(daemonCommand),
  } as Record<string, boolean>;
};

type Flow = {
  startedAt: string;
  finishedAt: string;
  timedOut: boolean;
  summaries: MessageSummary[];
  ids: Agents;
  noteSentAt: number;
  builderListedActive: boolean;
};

const messagesOf = async (service: OpenCodeService, id: string) => {
  // The route pages its answer: the most one page holds, and a full page fails the read.
  const response = await fetch(new URL(`/api/session/${id}/message?limit=200`, service.url), {
    headers: service.authorization === undefined ? {} : { authorization: service.authorization },
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
    proxy: false,
    keepalive: false,
    verbose: false,
  } as RequestInit);
  if (!response.ok) {
    throw new Error(`the messages of a session: HTTP ${response.status}`);
  }
  const answer = (await response.json()) as { data?: unknown[] };
  if ((answer.data?.length ?? 0) >= 200) {
    throw new Error('the messages of a session fill a whole page');
  }
  return sessionMessagesOf(answer);
};

// Every message with its state, read as the operator: a tool call as an agent carries no OpenCode
// session, so it would clear that agent's hint (ADR 0037), and the run's agents would go unwoken.
const operatorSummaries = async (operator: DaemonClient): Promise<MessageSummary[]> => {
  const entries = await operator.messagesAfter(Maybe.none(), AbortSignal.timeout(10_000));
  return Promise.all(
    entries.map(async (entry) => ({
      id: entry.id,
      kind: entry.kind,
      from: entry.from,
      to: entry.to,
      sent_at: entry.sentAt,
      state: (await operator.showMessage(entry.id)).state,
    })),
  );
};

// The flow: the builder's setup prompt, the busy note, the coordinator's setup prompt, and then
// only pointers, until the run is over or its 15 minutes are up. Each session's client process is
// checked for its isolation while it runs.
const runFlow = async (
  prepared: Prepared,
  served: Served,
  live: LiveProcesses,
  openCode: { client: FetchOpenCodeClient; service: OpenCodeService; sessions: Session[] },
  duringFlow: Record<string, boolean>,
): Promise<Flow> => {
  const { client, service } = openCode;
  const { install, model, workspaces, runDirectory, shared } = prepared;
  const active = () => client.activeSessions(service);
  const startAgent = async (agent: keyof Agents, prompt: string) => {
    const session = startSession({
      name: agent,
      command: openCodeSharedRunCommand({ binary: install.binary, model, title: agent, prompt }),
      place: { workspace: workspaces[agent], runDirectory, configuration: shared.XDG_CONFIG_HOME },
      environment: shared,
      live,
    });
    openCode.sessions.push(session);
    duringFlow[`${isolationCheck(`${agent}'s client`)}; read as its setup prompt went out`] =
      isolatedFrom(await commandOf(session.process.pid), isolationOf(prepared));
    return session;
  };
  const sessionIdOf = async (agent: keyof Agents) =>
    sessionIdIn(await Bun.file(join(runDirectory, `${agent}.jsonl`)).text()) ?? '';
  const startedAt = new Date().toISOString();
  // The builder first: Ripple learns its session only from its first tool call.
  const builder = await startAgent('builder', builderPrompt);
  const ids: Agents = { coordinator: '', builder: '' };
  await until(
    "the builder's session and its first Ripple tool call",
    async () => {
      ids.builder = await sessionIdOf('builder');
      return ids.builder !== '' && (await Bun.file(builder.transcript).text()).includes('ripple.');
    },
    { timeoutMs: 180_000, live },
  );
  await Bun.sleep(3_000);
  const builderListedActive = (await active()).has(ids.builder);
  const scriptClient = await connect(
    `http://127.0.0.1:${served.daemon.port}/mcp`,
    served.tokens.script,
  );
  const sent = await callTool(scriptClient, 'send', {
    to: 'builder',
    kind: 'note',
    body: scriptNote,
    idempotency_key: 'opencode-run-busy-note',
  });
  await scriptClient.close();
  const noteSentAt = Date.parse(String(sent.sent_at));
  console.log(`opencode run: busy note sent (builder listed active: ${builderListedActive})`);
  await finishSession(builder, { timeoutMinutes: 5, graceMilliseconds: sessionGraceMilliseconds });
  const operator = new DaemonClient(prepared.dataDirectory, served.daemon.port, rippleVersion);
  const allSummaries = () => operatorSummaries(operator);
  await until(
    "the builder's handling of the script's note",
    async () =>
      !(await active()).has(ids.builder) &&
      (await allSummaries()).some(
        (message) => message.from === 'script' && message.state === 'acknowledged',
      ),
    { timeoutMs: 300_000, live },
  );
  duringFlow[
    "the builder was idle by OpenCode's signal before the coordinator's setup prompt; read after the busy note was handled"
  ] = !(await active()).has(ids.builder);
  await startAgent('coordinator', coordinatorPrompt);
  await until(
    "the coordinator's session",
    async () => {
      ids.coordinator = await sessionIdOf('coordinator');
      return ids.coordinator !== '';
    },
    { timeoutMs: 120_000, live },
  );
  const deadline = performance.now() + 15 * 60 * 1000;
  let quiet = { conversation: '', since: performance.now() };
  let summaries: MessageSummary[] = [];
  let timedOut = true;
  while (performance.now() < deadline && !live.isStopping()) {
    await Bun.sleep(3_000);
    summaries = await allSummaries();
    const conversation = summaries.map((message) => `${message.id}:${message.state}`).join(' ');
    quiet =
      conversation === quiet.conversation ? quiet : { conversation, since: performance.now() };
    const running = await active();
    const waiting = (await operator.listAgents()).filter((agent) => agent.waiting);
    console.log(
      `opencode run: ${summaries.length} messages, running: coordinator ${running.has(ids.coordinator)}, builder ${running.has(ids.builder)}, waiting: ${waiting.map((agent) => agent.name).join(' ') || 'none'}`,
    );
    const state = { summaries, active: running, sessions: [ids.coordinator, ids.builder] };
    if (openCodeRunIsOver({ ...state, quietMilliseconds: performance.now() - quiet.since })) {
      timedOut = false;
      break;
    }
  }
  const finishedAt = new Date().toISOString();
  return { startedAt, finishedAt, timedOut, summaries, ids, noteSentAt, builderListedActive };
};

// The run's secrets, gone at its end, pass or fail: each agent's token in its workspace, the
// daemon's data with the operator token, both files that hold the service's password (its state
// file and its configuration), and OpenCode's data folder, which holds the link to the operator's
// login and the copy OpenCode imports from it.
const removeSecrets = async (prepared: Prepared) => {
  for (const path of [
    join(prepared.workspaces.coordinator, 'opencode.json'),
    join(prepared.workspaces.builder, 'opencode.json'),
    prepared.dataDirectory,
    prepared.serviceFile,
    join(prepared.shared.XDG_CONFIG_HOME, 'opencode', 'service.json'),
    join(prepared.shared.XDG_DATA_HOME, 'opencode'),
  ]) {
    await rm(path, { recursive: true, force: true });
  }
};

// How many files of the run folder hold a secret: read and searched in this process, so no secret
// is ever on a command line.
const secretFilesIn = async (runDirectory: string, secrets: string[]): Promise<number> => {
  const entries = await readdir(runDirectory, { recursive: true, withFileTypes: true }).catch(
    () => [],
  );
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => Bun.file(join(entry.parentPath, entry.name)).bytes()),
  );
  return secretFileCount(files, secrets);
};

// What is left after every stop: processes that name the run folder, and the operator's files.
const afterStop = async (prepared: Prepared, secrets: string[]) => {
  const remaining = async () =>
    linesNaming(
      (await runOrThrow(['ps', '-axEww', '-o', 'pid=,command='])).stdout,
      prepared.runDirectory,
    );
  // The service takes a moment to exit after its stop: up to 15 s, then the last sweep.
  const ended = async () => (await remaining()).length === 0;
  await until('every process of the run to end', ended, { timeoutMs: 15_000 }).catch(() =>
    stopProcessesUnder([prepared.runDirectory]),
  );
  const leftover = await remaining();
  const operatorAfter = await operatorOpenCode(prepared.home, process.env);
  const changed = filesChanged(prepared.operatorBefore.hashes, operatorAfter.hashes);
  const samePid = prepared.operatorBefore.pid === operatorAfter.pid;
  const secretFiles = await secretFilesIn(prepared.runDirectory, secrets);
  return {
    leftBehind: leavesSomethingBehind({
      processes: leftover.length,
      changedFiles: changed.length,
      samePid,
      secretFiles,
    }),
    lines: [
      `${leftover.length === 0 ? 'No' : leftover.length} process's environment or command named the run folder after the stop (\`ps -axEww\`).`,
      `The operator's OpenCode configuration and state files and their login: ${Object.keys(prepared.operatorBefore.hashes).length} files before, ${changed.length === 0 ? 'every one hashing the same after the run' : `${changed.length} changed`}.`,
      `The operator's own service file named ${samePid ? 'the same pid before and after the run' : 'another pid after the run'}.`,
      `The run's secrets were removed at its end, and ${secretFiles === 0 ? 'no file' : `${secretFiles} files`} of the run folder held a token or the service's password afterwards (searched in memory, counted only).`,
    ],
  };
};

type Written = {
  prepared: Prepared;
  served: Served;
  flow: Flow;
  checklist: Record<string, boolean>;
  preconditions: Record<string, boolean>;
  duringFlow: Record<string, boolean>;
  sessions: RunSessions;
  turnEnds: number[];
  messages: string[];
  daemonLog: string;
  after: Awaited<ReturnType<typeof afterStop>>;
};

const writeEvidence = async (written: Written) => {
  const { prepared, served, flow, after } = written;
  const passed = runPassed({
    timedOut: flow.timedOut,
    checklist: written.checklist,
    leftBehind: after.leftBehind,
  });
  const directory = passed
    ? join(prepared.root, 'docs', 'evidence', 'opencode-wake')
    : join(prepared.runDirectory, 'evidence');
  const temporary = { alias: tmpdir(), real: await realpath(tmpdir()) };
  const places = runPlacesOf({
    checkout: prepared.root,
    harnesses: prepared.harnessesRoot,
    home: prepared.home,
    temporary,
    runFolder: prepared.runDirectory,
  });
  const secrets = secretsOf(Object.values(served.tokens), served.serviceFile.password);
  const write = (file: string, text: string) =>
    writeFile(join(directory, file), redactRun(text, { ...places, secrets }));
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  await write(
    'README.md',
    composeReadme({
      passed,
      timedOut: flow.timedOut,
      startedAt: flow.startedAt,
      finishedAt: flow.finishedAt,
      commit: (
        await runOrThrow(['git', 'rev-parse', '--short', 'HEAD'], { cwd: prepared.root })
      ).stdout.trim(),
      versions: {
        ripple: (await run([prepared.binary, '--version'])).stdout.trim(),
        OpenCode: `opencode v${version}, the release's opencode-darwin-arm64.zip with SHA-256 \`${prepared.install.zipHash}\`, run as one shared background service with a HOME and XDG folders of the run's own`,
        Bun: Bun.version,
        Model: `${prepared.model} for both agents, set in the run's own OpenCode configuration folder`,
      },
      preconditions: written.preconditions,
      duringFlow: written.duringFlow,
      configuration: prepared.configuration,
      checklist: written.checklist,
      summaries: flow.summaries,
      sessions: written.sessions,
      sessionIds: flow.ids,
      busy: { noteSentAt: flow.noteSentAt, turnEnds: written.turnEnds },
      afterStop: after.lines,
    }),
  );
  await write('messages.md', messagesMarkdown(written.messages));
  await write('daemon.log', written.daemonLog);
  console.log(
    passed
      ? 'opencode run passed: evidence in docs/evidence/opencode-wake'
      : `opencode run failed: evidence in ${directory}`,
  );
  return passed;
};

// Runs the OpenCode mode and returns the exit code. Everything it starts is tracked in the run's
// LiveProcesses, which stops it at the end and on SIGINT, SIGTERM or SIGHUP, and the last sweep stops
// any process whose environment names the run folder. Everything stops before the evidence is
// written, so the evidence says what was left.
export const runOpenCodeMode = async (options: OpenCodeRunOptions): Promise<number> => {
  const prepared = await prepare(options);
  const live = new LiveProcesses();
  const stopService = async () => {
    await run([prepared.install.binary, 'service', 'stop'], {
      environment: prepared.base,
      cwd: prepared.runDirectory,
    });
  };
  const settle = stopOnInterruption(live, async () => {
    await stopService();
    await stopProcessesUnder([prepared.runDirectory]);
    await removeSecrets(prepared);
  });
  const sessions: Session[] = [];
  const client = new FetchOpenCodeClient(prepared.serviceFile);
  const stopAll = async () => {
    client.close();
    for (const session of sessions) {
      await stopSession(session, sessionGraceMilliseconds).catch(() => undefined);
    }
    await settle();
  };
  // The secrets known so far, counted in the run folder after the stop on every path.
  let secrets: string[] = [];
  try {
    const served = await serve(prepared, live, stopService);
    secrets = secretsOf(Object.values(served.tokens), served.serviceFile.password);
    const service = await client.service();
    const preconditions = await assertPreconditions(prepared, served);
    if (!Object.values(preconditions).every(Boolean)) {
      throw new Error(`a precondition failed: ${JSON.stringify(preconditions, null, 2)}`);
    }
    const duringFlow: Record<string, boolean> = {};
    const flow = await runFlow(prepared, served, live, { client, service, sessions }, duringFlow);
    const coordinatorMessages = await messagesOf(service, flow.ids.coordinator);
    const builderMessages = await messagesOf(service, flow.ids.builder);
    const runSessions: RunSessions = {
      coordinator: { setupPrompt: coordinatorPrompt, messages: coordinatorMessages.user },
      builder: { setupPrompt: builderPrompt, messages: builderMessages.user },
    };
    const busy = {
      noteSentAt: flow.noteSentAt,
      builderListedActive: flow.builderListedActive,
      turnEnds: builderMessages.turnEnds,
    };
    const checklist = {
      ...Object.fromEntries(
        Object.entries(preconditions).map(([check, met]) => [`precondition: ${check}`, met]),
      ),
      ...Object.fromEntries(
        Object.entries(duringFlow).map(([check, met]) => [`during the flow: ${check}`, met]),
      ),
      ...checkOpenCodeRun({ summaries: flow.summaries, sessions: runSessions, busy }),
    };
    const messages = await Promise.all(
      flow.summaries.map(
        async ({ id }) =>
          (await run([prepared.binary, 'inspect', 'message', id], { environment: served.operator }))
            .stdout,
      ),
    );
    const daemonLog = served.daemon.log();
    await stopAll();
    const after = await afterStop(prepared, secrets);
    const passed = await writeEvidence({
      prepared,
      served,
      flow,
      checklist,
      preconditions,
      duringFlow,
      sessions: runSessions,
      turnEnds: busy.turnEnds,
      messages,
      daemonLog,
      after,
    });
    return passed ? 0 : 1;
  } finally {
    await stopAll();
    const secretFiles = await secretFilesIn(prepared.runDirectory, secrets);
    console.log(`opencode run: ${secretFiles} files of the run folder hold a secret after its end`);
  }
};
