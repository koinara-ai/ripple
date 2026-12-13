// The OMP wake run (issue #297, ADR 0043): a coordinator and a builder, each a long-lived OMP
// session (its RPC mode, which keeps the session open on stdin) in a workspace of its own, with
// Ripple's OMP extension installed in each workspace by `ripple wake install omp`, exchange a
// handover, a question, an answer and a result through a daemon whose ripple.toml says
// `[daemon] wake = "in-session"` and nothing else. The script sends each session one setup prompt;
// every later turn begins with a pointer the extension sent from inside its own session. Its pure
// rules are scripts/omp-wake-verdict.ts and scripts/opencode-verdict.ts.

import { chmod, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { $, type FileSink } from 'bun';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { version as rippleVersion } from '../package.json' with { type: 'json' };
import { harnessEnvironment } from './harness-environment';
import {
  ompBinaryIn,
  omp as ompHarness,
  ompRpcCommand,
  type Place,
  type Session,
  sessionEnvironment,
  sessionGraceMilliseconds,
  startSession,
  stopSession,
} from './headless-harnesses';
import { stopProcessesUnder } from './herdr';
import { LiveProcesses, stopOnInterruption } from './live-processes';
import { afterStopLines, composeOmpReadme } from './omp-wake-evidence';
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
  ompSessionOf,
  readyForBusyNote,
  singlePid,
  wakesOnlyInSession,
} from './omp-wake-verdict';
import {
  composeWakeRunToml,
  hasWakeFlag,
  linesNaming,
  runPassed,
  secretsOf,
} from './opencode-verdict';
import { gitIsolation, run, runOrThrow } from './processes';
import { messagesMarkdown } from './real-run-conversation';
import { prepareWorkspace, task } from './real-run-preparation';
import { findToken } from './real-run-setup';
import { redactRun, runPlacesOf } from './redaction';
import { callTool, connect, rippleEnvironment, startDaemon } from './ripple-daemon';
import { commandOf, operatorSummaries, type RunMessage, secretFilesIn, until } from './run-helpers';

export type OmpRunOptions = { root: string; binary: string; harnessesRoot: string; home: string };

type Agents<Value> = { coordinator: Value; builder: Value };

const flowMinutes = 25;

const builderPrompt = [
  'You are the agent "builder" in Ripple, and your coordinator is the agent "coordinator".',
  'Load the ripple skill. Call the ripple agents tool once, then end your turn: do not call wait.',
  'A Ripple extension in this session wakes you with a line in <ripple> tags when you have news.',
  'Each time it does, call the ripple wait tool once with timeout_seconds 0, handle what it returned, and end your turn without calling wait again.',
  'Handle a task by doing it in this workspace, and ask your coordinator with a question before deciding anything the task says to ask about.',
  'Acknowledge a note that needs no reply.',
].join(' ');

const coordinatorPrompt = [
  'You are the agent "coordinator" in Ripple, and your builder is the agent "builder".',
  `Load the ripple skill. Send builder a note with this task, then end your turn without calling wait: ${task}`,
  'A Ripple extension in this session wakes you with a line in <ripple> tags when you have news.',
  'Each time it does, call the ripple wait tool once with timeout_seconds 0, handle what it returned, and end your turn without calling wait again.',
  'Answer a question about accented letters with: transliterate them to ASCII, so "é" becomes "e" and "ñ" becomes "n".',
  'Acknowledge a result once it names the files, the test command and its output.',
].join(' ');

const scriptNote =
  'A note from the run script, sent while you work: it needs no reply. Acknowledge it.';

// The run's folders, files, workspaces and configuration, before anything starts.
const prepare = async (options: OmpRunOptions) => {
  const { root, binary, harnessesRoot } = options;
  const ompRoot = join(harnessesRoot, 'omp');
  const stamp = new Date().toISOString().replaceAll(':', '-');
  const runDirectory = join(ompRoot, 'runs', `real-${stamp}`);
  const workspaces: Agents<string> = {
    coordinator: join(runDirectory, 'ws-coordinator'),
    builder: join(runDirectory, 'ws-builder'),
  };
  const dataDirectory = join(runDirectory, 'ripple-data');
  await $`bun run build`.cwd(root).quiet();
  await mkdir(runDirectory, { recursive: true, mode: 0o700 });
  await chmod(runDirectory, 0o700);
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  await prepareWorkspace(workspaces.coordinator);
  await prepareWorkspace(workspaces.builder);
  const configuration = composeWakeRunToml({
    wake: 'in-session',
    agents: (['coordinator', 'builder'] as const).map((name) => ({
      name,
      harness: 'omp',
      mcpConfig: join(workspaces[name], '.omp', 'mcp.json'),
    })),
    skillFolders: [
      join(workspaces.coordinator, '.agents', 'skills'),
      join(workspaces.builder, '.agents', 'skills'),
    ],
  });
  const configurationFile = join(runDirectory, 'ripple.toml');
  await writeFile(configurationFile, configuration);
  await runOrThrow([binary, 'config', 'check', '--config', configurationFile]);
  // The extension in each workspace's project folder, so the harness's own HOME is left as it was.
  for (const workspace of Object.values(workspaces)) {
    await runOrThrow([binary, 'wake', 'install', 'omp', '--dir', join(workspace, '.omp')]);
  }
  return {
    ...options,
    ompRoot,
    ompHome: join(ompRoot, 'home'),
    runDirectory,
    workspaces,
    dataDirectory,
    configuration,
    configurationFile,
    // The daemon's environment: the operator's allowlist, a HOME of the run's own, and git
    // isolated; so no RIPPLE_* and no HERDR_* variable.
    base: harnessEnvironment(process.env, {
      HOME: join(runDirectory, 'daemon-home'),
      ...gitIsolation,
      GIT_CEILING_DIRECTORIES: runDirectory,
    }),
  };
};

type Prepared = Awaited<ReturnType<typeof prepare>>;

const tokenIn = async (workspace: string) =>
  findToken(JSON.parse(await readFile(join(workspace, '.omp', 'mcp.json'), 'utf8')), 'omp');

// The daemon, the agents apply registers, and the script's own agent.
const serve = async (prepared: Prepared, live: LiveProcesses) => {
  const { binary, dataDirectory, configurationFile, base } = prepared;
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
  console.log(`omp run: daemon on ${daemon.port}`);
  return { daemon, operator, tokens };
};

type Served = Awaited<ReturnType<typeof serve>>;

// Each session's own OMP daemon folder: OMP's background daemon keeps the environment of the session
// that started it, its token included, so the two agents never share one.
const daemonFolderOf = (prepared: Prepared, agent: keyof Agents<string>) =>
  join(prepared.runDirectory, `omp-daemon-${agent}`);

const placeOf = (prepared: Prepared, agent: keyof Agents<string>): Place => ({
  workspace: prepared.workspaces[agent],
  runDirectory: prepared.runDirectory,
  configuration: join(prepared.runDirectory, `config-${agent}`),
});

// A session's own variables: the harness's HOME, its own OMP daemon folder in the run, and its
// agent's token and the run's port, which the extension reads.
const sessionVariables = (
  prepared: Prepared,
  served: Served,
  agent: keyof Agents<string>,
): Record<string, string> => ({
  ...ompHarness(prepared.ompRoot).environment(placeOf(prepared, agent)),
  OMP_DAEMON_DIR: daemonFolderOf(prepared, agent),
  RIPPLE_TOKEN: served.tokens[agent],
  RIPPLE_PORT: String(served.daemon.port),
});

// The command line of the process that listens on the daemon's port: exactly one, or the run fails.
const daemonCommandOf = async (port: number) => {
  const pid = singlePid((await runOrThrow(['lsof', '-t', `-iTCP:${port}`, '-sTCP:LISTEN'])).stdout);
  const command = await commandOf(pid);
  if (command.trim() === '') {
    throw new Error(`ps printed no command line for the daemon's pid ${pid}`);
  }
  return command;
};

// Each precondition of the run, read from its files, its processes and each session's environment.
const assertPreconditions = async (prepared: Prepared, served: Served) => {
  const daemonCommand = await daemonCommandOf(served.daemon.port);
  const source = await readFile(
    join(prepared.root, 'src', 'wake', 'infrastructure', 'adapters', 'omp', 'ripple.ts'),
    'utf8',
  );
  const installed = await Promise.all(
    Object.values(prepared.workspaces).map((workspace) =>
      readFile(join(workspace, '.omp', 'extensions', 'ripple.ts'), 'utf8'),
    ),
  );
  const isolated = (agent: keyof Agents<string>) =>
    isolationProblems(
      sessionEnvironment(
        process.env,
        placeOf(prepared, agent),
        sessionVariables(prepared, served, agent),
      ),
      {
        folder: prepared.runDirectory,
        port: served.daemon.port,
        home: prepared.ompHome,
        daemonFolder: daemonFolderOf(prepared, agent),
      },
    ).length === 0;
  const environmentCheck = (agent: string) =>
    `the ${agent}'s environment: the harness's own HOME, an OMP daemon folder of its own and XDG folders of the run's own, its token and the run's port, no other wake path's variable`;
  return {
    'the daemon binds the in-session wake only: its ripple.toml says wake = "in-session", and it has no --wake flag':
      wakesOnlyInSession(prepared.configuration) && !hasWakeFlag(daemonCommand),
    "the daemon's environment names no RIPPLE_* or HERDR_* variable":
      !namesRippleOrHerdrVariable(daemonCommand),
    "each workspace's extension is the binary's, byte for byte, written by ripple wake install omp":
      extensionsMatch(installed, source),
    [environmentCheck('coordinator')]: isolated('coordinator'),
    [environmentCheck('builder')]: isolated('builder'),
  } as Record<string, boolean>;
};

const startAgent = (
  prepared: Prepared,
  served: Served,
  live: LiveProcesses,
  agent: keyof Agents<string>,
) =>
  startSession({
    name: agent,
    command: ompRpcCommand({
      binary: ompBinaryIn(prepared.ompRoot),
      workspace: prepared.workspaces[agent],
    }),
    place: placeOf(prepared, agent),
    environment: sessionVariables(prepared, served, agent),
    live,
    stdin: 'pipe',
    stamped: true,
  });

const transcriptOf = (session: Session) => readFile(session.transcript, 'utf8').catch(() => '');

const sessionOf = async (session: Session): Promise<OmpSession> =>
  ompSessionOf(await transcriptOf(session));

const prompt = async (session: Session, id: string, text: string) => {
  const stdin = session.process.stdin as FileSink;
  stdin.write(ompPromptLine(id, text));
  await stdin.flush();
};

type Flow = {
  startedAt: string;
  finishedAt: string;
  timedOut: boolean;
  summaries: RunMessage[];
  busyNote: { id: string; sentAt: number } | undefined;
};

// Sends the busy note as the script's own agent, and gives its id and when Ripple stored it.
const sendBusyNote = async (served: Served) => {
  const client = await connect(`http://127.0.0.1:${served.daemon.port}/mcp`, served.tokens.script);
  try {
    const sent = await callTool(client, 'send', {
      to: 'builder',
      kind: 'note',
      body: scriptNote,
      idempotency_key: 'omp-run-busy-note',
    });
    return { id: String(sent.id), sentAt: Date.parse(String(sent.sent_at)) };
  } finally {
    await client.close();
  }
};

// The flow: both sessions ready on their RPC wire and both agents' tokens seen by the daemon, the
// builder's setup prompt, then the coordinator's once the builder is idle, the busy note while the
// builder works on its first pointer, and then only pointers, until the run is over or its time is up.
const runFlow = async (
  prepared: Prepared,
  served: Served,
  live: LiveProcesses,
  sessions: Agents<Session>,
  duringFlow: Record<string, boolean>,
): Promise<Flow> => {
  const operator = new DaemonClient(prepared.dataDirectory, served.daemon.port, rippleVersion);
  const startedAt = new Date().toISOString();
  const seenBoth = async () => {
    const agents = await operator.listAgents();
    return ['coordinator', 'builder'].every((name) =>
      agents.some((agent) => agent.name === name && agent.lastSeenAt.isSome()),
    );
  };
  const readyBoth = async () =>
    (await Promise.all(Object.values(sessions).map(transcriptOf))).every(isRpcReady);
  await until(
    "both sessions' RPC wire to be ready, and the daemon to have seen both agents' tokens",
    async () => (await readyBoth()) && (await seenBoth()),
    { timeoutMs: 120_000, live },
  );
  // OMP's own MCP client sends the same token, so this proves the token, not the extension's request.
  duringFlow["the daemon saw each agent's token before any prompt"] = await seenBoth();
  await prompt(sessions.builder, 'builder-setup', builderPrompt);
  await until(
    "the builder's setup turn to end",
    async () => {
      const builder = await sessionOf(sessions.builder);
      return builder.turnEnds.length > 0 && idleAt(builder, Date.now());
    },
    { timeoutMs: 300_000, live },
  );
  duringFlow["the builder was idle by OMP's signal before the coordinator's setup prompt"] = idleAt(
    await sessionOf(sessions.builder),
    Date.now(),
  );
  await prompt(sessions.coordinator, 'coordinator-setup', coordinatorPrompt);
  const deadline = performance.now() + flowMinutes * 60 * 1000;
  let quiet = { conversation: '', since: performance.now() };
  let summaries: RunMessage[] = [];
  let busyNote: Flow['busyNote'];
  let timedOut = true;
  while (performance.now() < deadline && !live.isStopping()) {
    await Bun.sleep(2_000);
    summaries = await operatorSummaries(operator);
    const coordinator = await sessionOf(sessions.coordinator);
    const builder = await sessionOf(sessions.builder);
    const now = Date.now();
    if (busyNote === undefined && readyForBusyNote(builder, now)) {
      busyNote = await sendBusyNote(served);
      console.log('omp run: busy note sent while the builder works');
    }
    const conversation = summaries.map((message) => `${message.id}:${message.state}`).join(' ');
    quiet =
      conversation === quiet.conversation ? quiet : { conversation, since: performance.now() };
    console.log(`omp run: ${summaries.length} messages`);
    const over = ompRunIsOver({
      summaries,
      busyNote: busyNote?.id,
      sessions: [coordinator, builder],
      now,
      quietMilliseconds: performance.now() - quiet.since,
    });
    if (over) {
      timedOut = false;
      break;
    }
  }
  return { startedAt, finishedAt: new Date().toISOString(), timedOut, summaries, busyNote };
};

// The run's secrets, gone at its end, pass or fail: each workspace's MCP entry with its token, and
// the daemon's data with the operator token.
const removeSecrets = async (prepared: Prepared) => {
  for (const path of [
    join(prepared.workspaces.coordinator, '.omp', 'mcp.json'),
    join(prepared.workspaces.builder, '.omp', 'mcp.json'),
    prepared.dataDirectory,
  ]) {
    await rm(path, { recursive: true, force: true });
  }
};

// What is left after every stop: processes that name the run folder, and files that hold a token,
// in the run folder and among the harness HOME's files changed since the run began.
const afterStop = async (prepared: Prepared, secrets: string[], runStartedAt: number) => {
  const remaining = async () =>
    linesNaming(
      (await runOrThrow(['ps', '-axEww', '-o', 'pid=,command='])).stdout,
      prepared.runDirectory,
    );
  await until('every process of the run to end', async () => (await remaining()).length === 0, {
    timeoutMs: 15_000,
  }).catch(() => stopProcessesUnder([prepared.runDirectory]));
  const left = {
    processes: (await remaining()).length,
    runSecretFiles: await secretFilesIn(prepared.runDirectory, secrets),
    homeSecretFiles: await secretFilesIn(prepared.ompHome, secrets, runStartedAt),
  };
  return {
    leftBehind: left.processes + left.runSecretFiles + left.homeSecretFiles > 0,
    lines: afterStopLines(left),
  };
};

// Runs the OMP mode and returns the exit code. Everything it starts is tracked in the run's
// LiveProcesses, which stops it at the end and on SIGINT, SIGTERM or SIGHUP; the last sweep stops
// any process whose environment names the run folder, OMP's daemons included.
export const runOmpMode = async (options: OmpRunOptions): Promise<number> => {
  const runStartedAt = Date.now();
  const prepared = await prepare(options);
  const live = new LiveProcesses();
  const settle = stopOnInterruption(live, async () => {
    await stopProcessesUnder([prepared.runDirectory]);
    await removeSecrets(prepared);
  });
  const started: Session[] = [];
  const stopAll = async () => {
    for (const session of started) {
      await stopSession(session, sessionGraceMilliseconds).catch(() => undefined);
    }
    await settle();
  };
  let secrets: string[] = [];
  try {
    const served = await serve(prepared, live);
    secrets = secretsOf(Object.values(served.tokens), undefined);
    const preconditions = await assertPreconditions(prepared, served);
    if (!Object.values(preconditions).every(Boolean)) {
      throw new Error(`a precondition failed: ${JSON.stringify(preconditions, null, 2)}`);
    }
    const sessions = {
      coordinator: startAgent(prepared, served, live, 'coordinator'),
      builder: startAgent(prepared, served, live, 'builder'),
    };
    started.push(sessions.coordinator, sessions.builder);
    const duringFlow: Record<string, boolean> = {};
    const flow = await runFlow(prepared, served, live, sessions, duringFlow);
    const runSessions = {
      coordinator: {
        session: await sessionOf(sessions.coordinator),
        setupPrompt: coordinatorPrompt,
      },
      builder: { session: await sessionOf(sessions.builder), setupPrompt: builderPrompt },
    };
    const checklist = {
      ...Object.fromEntries(
        Object.entries(duringFlow).map(([check, met]) => [`during the flow: ${check}`, met]),
      ),
      ...checkOmpRun({ summaries: flow.summaries, sessions: runSessions, busyNote: flow.busyNote }),
    };
    const messages = await Promise.all(
      flow.summaries.map(
        async ({ id }) =>
          (await run([prepared.binary, 'inspect', 'message', id], { environment: served.operator }))
            .stdout,
      ),
    );
    const daemonLog = served.daemon.log();
    const ompVersion = (
      await run([ompBinaryIn(prepared.ompRoot), '--version'], {
        environment: sessionEnvironment(
          process.env,
          placeOf(prepared, 'coordinator'),
          sessionVariables(prepared, served, 'coordinator'),
        ),
      })
    ).stdout.trim();
    await stopAll();
    const after = await afterStop(prepared, secrets, runStartedAt);
    const passed = runPassed({ timedOut: flow.timedOut, checklist, leftBehind: after.leftBehind });
    const directory = passed
      ? join(prepared.root, 'docs', 'evidence', 'omp-wake')
      : join(prepared.runDirectory, 'evidence');
    const places = runPlacesOf({
      checkout: prepared.root,
      harnesses: prepared.harnessesRoot,
      home: prepared.home,
      temporary: { alias: tmpdir(), real: await realpath(tmpdir()) },
      runFolder: prepared.runDirectory,
    });
    const write = (file: string, text: string) =>
      writeFile(join(directory, file), redactRun(text, { ...places, secrets }));
    await mkdir(directory, { recursive: true });
    const model = modelIn(
      await readFile(join(prepared.ompHome, '.omp', 'agent', 'config.yml'), 'utf8').catch(() => ''),
    );
    await write(
      'README.md',
      composeOmpReadme({
        passed,
        timedOut: flow.timedOut,
        startedAt: flow.startedAt,
        finishedAt: flow.finishedAt,
        commit: (
          await runOrThrow(['git', 'rev-parse', '--short', 'HEAD'], { cwd: prepared.root })
        ).stdout.trim(),
        versions: {
          ripple: (await run([prepared.binary, '--version'])).stdout.trim(),
          OMP: `${ompVersion}, an isolated install with its own logged-in HOME, run as \`omp --mode rpc --auto-approve\``,
          Bun: Bun.version,
          Model: `${model} for both agents, OMP's default model role in its isolated HOME`,
        },
        preconditions,
        checklist,
        configuration: prepared.configuration,
        summaries: flow.summaries,
        sessions: runSessions,
        busyNote: flow.busyNote,
        afterStop: after.lines,
      }),
    );
    await write('messages.md', messagesMarkdown(messages));
    await write('daemon.log', daemonLog);
    console.log(
      passed
        ? 'omp run passed: evidence in docs/evidence/omp-wake'
        : `omp run failed: evidence in ${directory}`,
    );
    return passed ? 0 : 1;
  } finally {
    await stopAll();
    const secretFiles = await secretFilesIn(prepared.runDirectory, secrets);
    console.log(`omp run: ${secretFiles} files of the run folder hold a secret after its end`);
  }
};
