// The real run inside Herdr (issue #125, ADR 0022): an OMP coordinator and an OpenCode builder, each
// an interactive session in its own Herdr pane, wired to a daemon that wakes through Herdr. The
// script prompts the coordinator once; from then on only Ripple's pointers wake either agent.
//
// Setup is configuration, as in the headless mode (scripts/real-run-preparation.ts): a ripple.toml
// with `[daemon] wake = "herdr"`, then `ripple config check` and `ripple apply`, which also writes
// the Herdr headers into each harness configuration.

import { mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  carryOut,
  type HeadlessHarness,
  ompBinaryIn,
  omp as ompHarness,
  type Place,
  sessionEnvironment,
} from './headless-harnesses';
import {
  HerdrServer,
  ompDaemonFolderIn,
  openCodeShowsConnectedMcp,
  type Pointer,
  stopProcessesUnder,
  withoutShell,
} from './herdr';
import {
  checkHerdrRun,
  emptyPaneRecord,
  herdrRunIsOver,
  herdrRunPassed,
  type PaneRecord,
  quietAfter,
  recordRead,
} from './herdr-verdict';
import { LiveProcesses, stopOnInterruption } from './live-processes';
import { run } from './processes';
import {
  collectConversation,
  collectSummaries,
  type MessageSummary,
  messagesMarkdown,
} from './real-run-conversation';
import { applyRun, prepareRun, task, versionOf } from './real-run-preparation';
import { withoutAppliedConfiguration } from './real-run-setup';
import { redactRun, runPlacesOf, secretOf } from './redaction';
import { startDaemon } from './ripple-daemon';

export type HerdrRunOptions = {
  root: string;
  binary: string;
  place: Place;
  dataDirectory: string;
  harnessesRoot: string;
  home: string;
  builder: HeadlessHarness;
  builderModel: string;
};

type Panes = { coordinator: string; builder: string };

type PaneTexts = { coordinator: string[]; builder: string[] };

type PaneRecords = { coordinator: PaneRecord; builder: PaneRecord };

const pollMilliseconds = 3_000;

// Never holds the pointer's own form, or the coordinator's pane would show a pointer it typed. The
// coordinator passes the task word for word: one run's coordinator put the accents policy in its
// handover, and the builder had nothing left to ask.
const coordinatorPrompt = `You are the agent "coordinator" in Ripple, and your builder is the agent "builder".
Load the ripple skill and follow it.
1. Hand the builder this task in one note (with an idempotency key), word for word, adding nothing: ${task}
   Keep the policy for accented letters to yourself until the builder asks: it is the builder's question to ask.
2. Then end your turn instead of waiting. When news arrives for you, Ripple types a line into this session that tells you to call the ripple wait tool: call it then.
3. Answer every question the builder asks with an answer reply. Policy for accented letters: transliterate them to plain ASCII (é becomes e, ñ becomes n). Then end your turn again.
4. When the builder's result arrives, check its evidence by running bun test in this directory, acknowledge the result, and say "Result accepted".
Edit no file yourself.`;

// The installs this mode runs, checked before anything starts.
const findHarnesses = async (harnessesRoot: string) => {
  const installSteps = `Install the harnesses of the Herdr run as the usage notes at the top of scripts/real-run.ts say:
  Herdr: the release binary for this platform from herdrdev/herdr v0.9.5, as <harnesses>/herdr/herdr
  OMP: an isolated install in <harnesses>/omp, logged in with its own HOME
  OpenCode: \`opencode\` on PATH, logged in`;
  const herdr = join(harnessesRoot, 'herdr', 'herdr');
  const omp = ompBinaryIn(join(harnessesRoot, 'omp'));
  const opencode = Bun.which('opencode');
  const missing = [
    ...((await Bun.file(herdr).exists()) ? [] : [herdr]),
    ...((await Bun.file(omp).exists()) ? [] : [omp]),
    ...(opencode === null ? ['opencode on PATH'] : []),
  ];
  if (missing.length > 0 || opencode === null) {
    throw new Error(`The Herdr run is missing ${missing.join(', ')}.\n${installSteps}`);
  }
  return { herdr, omp, opencode };
};

type Installs = Awaited<ReturnType<typeof findHarnesses>>;

// OpenCode's interface takes no --model flag, and apply owns opencode.json: the model goes in the
// run's own OpenCode config folder.
const writeBuilderModel = async (configuration: string, model: string) => {
  await mkdir(join(configuration, 'opencode'), { recursive: true });
  await writeFile(
    join(configuration, 'opencode', 'opencode.json'),
    JSON.stringify({ $schema: 'https://opencode.ai/config.json', model }),
  );
};

type PaneSetup = {
  place: Place;
  installs: Installs;
  coordinator: HeadlessHarness;
  builder: HeadlessHarness;
};

// One pane per agent, each with its harness's isolated environment. `herdr agent start` runs each
// harness's own executable, so the pane's PATH holds them, and bun for OMP's shebang.
const openPanes = async (server: HerdrServer, setup: PaneSetup): Promise<Panes> => {
  const { place, installs } = setup;
  const panePath = [
    dirname(installs.omp),
    dirname(process.execPath),
    dirname(installs.opencode),
    '/usr/bin:/bin:/usr/sbin:/sbin',
  ].join(':');
  const paneEnvironment = (harness: HeadlessHarness) =>
    withoutShell(
      sessionEnvironment(process.env, place, {
        ...harness.environment(place),
        PATH: panePath,
        TERM: 'xterm-256color',
      }),
    );
  const coordinator = await server.createWorkspace(place.workspace, {
    ...paneEnvironment(setup.coordinator),
    OMP_DAEMON_DIR: ompDaemonFolderIn(server.home),
  });
  const builder = await server.splitRight(
    coordinator,
    place.workspace,
    paneEnvironment(setup.builder),
  );
  return { coordinator, builder };
};

const startAgents = async (server: HerdrServer, panes: Panes) => {
  await server.startAgent({
    name: 'coordinator',
    kind: 'omp',
    pane: panes.coordinator,
    args: ['--auto-approve'],
  });
  // Without --standalone, OpenCode tries the operator's shared background service.
  await server.startAgent({
    name: 'builder',
    kind: 'opencode',
    pane: panes.builder,
    args: ['--auto', '--standalone'],
  });
};

const readPanes = async (server: HerdrServer, panes: Panes): Promise<PaneTexts> => {
  const [coordinator, builder] = await Promise.all([
    server.read(panes.coordinator),
    server.read(panes.builder),
  ]);
  return { coordinator, builder };
};

// Each pane's text, for debugging, goes to the run directory and never to the repository.
const writePaneCopies = async (runDirectory: string, texts: PaneTexts) => {
  await writeFile(join(runDirectory, 'coordinator.pane.txt'), texts.coordinator.join('\n'));
  await writeFile(join(runDirectory, 'builder.pane.txt'), texts.builder.join('\n'));
};

// The builder's pane learns nothing from Ripple until the builder's own first MCP request reports
// it (ADR 0022), and a note sent before then wakes nobody, silently. So the coordinator is prompted
// only once OpenCode's footer shows its one MCP server, Ripple, connected; without that sign the
// run fails here rather than prompt into a race.
const waitForBuilderConnection = async (server: HerdrServer, panes: Panes, live: LiveProcesses) => {
  const connectionTimeoutMilliseconds = 90_000;
  const deadline = Date.now() + connectionTimeoutMilliseconds;
  while (Date.now() < deadline && !live.isStopping()) {
    const builder = await server.read(panes.builder);
    if (openCodeShowsConnectedMcp(builder.join('\n'))) {
      return;
    }
    await Bun.sleep(pollMilliseconds);
  }
  throw new Error(
    `the builder's OpenCode showed no connected MCP server within ${connectionTimeoutMilliseconds / 1000} s: its pane is copied to builder.pane.txt in the run directory`,
  );
};

type WatchedRun = {
  server: HerdrServer;
  panes: Panes;
  live: LiveProcesses;
  summaries: () => Promise<MessageSummary[]>;
};

// Reads both panes and the conversation every few seconds until the run is over, or its time is up.
const watchRun = async ({ server, panes, live, summaries }: WatchedRun) => {
  const runTimeoutMilliseconds = 15 * 60 * 1000;
  const deadline = Date.now() + runTimeoutMilliseconds;
  let records: PaneRecords = { coordinator: emptyPaneRecord, builder: emptyPaneRecord };
  let quiet = { conversation: '', since: Date.now() };
  let lastLine = '';
  while (Date.now() < deadline && !live.isStopping()) {
    await Bun.sleep(pollMilliseconds);
    const texts = await readPanes(server, panes);
    records = {
      coordinator: recordRead(records.coordinator, 'coordinator', texts.coordinator),
      builder: recordRead(records.builder, 'builder', texts.builder),
    };
    const conversation = await summaries();
    quiet = quietAfter(quiet, conversation, Date.now());
    const statuses = await server.statuses();
    const line = `real run: coordinator ${statuses[panes.coordinator] ?? 'gone'}, builder ${statuses[panes.builder] ?? 'gone'}, ${conversation.length} messages, pointers ${records.coordinator.pointers.length}/${records.builder.pointers.length}`;
    if (line !== lastLine) {
      console.log(line);
      lastLine = line;
    }
    const over = herdrRunIsOver({
      summaries: conversation,
      quietMilliseconds: Date.now() - quiet.since,
      statuses: {
        coordinator: statuses[panes.coordinator] ?? 'unknown',
        builder: statuses[panes.builder] ?? 'unknown',
      },
    });
    if (over) {
      return { records, timedOut: false };
    }
  }
  return { records, timedOut: true };
};

type Evidence = {
  passed: boolean;
  timedOut: boolean;
  startedAt: string;
  finishedAt: string;
  versions: Record<string, string>;
  headers: Record<string, Record<string, unknown>>;
  checklist: Record<string, boolean>;
  summaries: MessageSummary[];
  panes: Panes;
  records: PaneRecords;
  prompts: number;
};

const pointerLines = (owner: string, pane: string, pointers: Pointer[]) => [
  `- ${owner}'s pane (\`${pane}\`), ${pointers.length} ${pointers.length === 1 ? 'pointer' : 'pointers'}:`,
  ...pointers.map((pointer) => `  - \`${pointer.line}\``),
];

const composeReadme = (evidence: Evidence) =>
  [
    '# Real run: waking idle agents through Herdr',
    '',
    `Run from ${evidence.startedAt} to ${evidence.finishedAt}. Outcome: **${evidence.passed ? 'passed' : 'failed'}**${evidence.timedOut ? ' (timed out)' : ''}.`,
    '',
    'A coordinator in OMP and a builder in OpenCode ran as interactive sessions, each in its own [Herdr](https://herdr.dev) pane, and exchanged a handover, a question, an answer and a result through a daemon that wakes through Herdr, all started by `RIPPLE_REAL_RUN_WAKE=herdr bun run real-run` (`scripts/real-run.ts`). The run\'s `ripple.toml` says `[daemon] wake = "herdr"`, and `ripple apply` registered both agents and wrote their configurations. The script prompted the coordinator once and never prompted the builder: every other turn began with a pointer Ripple typed into the agent\'s pane.',
    '',
    '## Versions',
    '',
    ...Object.entries(evidence.versions).map(([name, value]) => `- ${name}: ${value}`),
    '',
    '## The headers `ripple apply` wrote',
    '',
    ...Object.entries(evidence.headers).map(
      ([file, headers]) =>
        `- \`${file}\`: ${Object.entries(headers)
          .map(([name, value]) => `\`"${name}": "${value}"\``)
          .join(' and ')}`,
    ),
    '',
    '## The checklist',
    '',
    ...Object.entries(evidence.checklist).map(([step, done]) => `- [${done ? 'x' : ' '}] ${step}`),
    '',
    '| Sent at | Kind | From | To | State | Id |',
    '| --- | --- | --- | --- | --- | --- |',
    ...evidence.summaries.map(
      (message) =>
        `| ${message.sent_at} | ${message.kind} | ${message.from} | ${message.to} | ${message.state} | \`${message.id}\` |`,
    ),
    '',
    '## The pointers Ripple typed',
    '',
    'Read from each pane with `herdr pane read`, in its `recent` and `recent-unwrapped` views, with box borders stripped and wrapped lines joined. Each pane lists the largest set one read showed:',
    '',
    ...pointerLines(
      'coordinator',
      evidence.panes.coordinator,
      evidence.records.coordinator.pointers,
    ),
    ...pointerLines('builder', evidence.panes.builder, evidence.records.builder.pointers),
    '',
    `Prompts the script sent: ${evidence.prompts}, to the coordinator.`,
    '',
    '## Files',
    '',
    '- `messages.md`: every message, as `ripple inspect message` prints it.',
    '- `daemon.log`: the daemon log on stderr.',
    '',
    "Pane and harness transcripts are never published: they hold the shell prompt, with the machine's host and user names, and machine paths. Only the pointer lines above come from the panes.",
    '',
  ].join('\n');

type EvidenceFiles = {
  directory: string;
  evidence: Evidence;
  messages: string[];
  daemonLog: string;
  redact: (text: string) => string;
};

const writeEvidence = async (files: EvidenceFiles) => {
  const write = (file: string, text: string) =>
    writeFile(join(files.directory, file), files.redact(text));
  await rm(files.directory, { recursive: true, force: true });
  await mkdir(files.directory, { recursive: true });
  await write('README.md', composeReadme(files.evidence));
  await write('messages.md', messagesMarkdown(files.messages));
  await write('daemon.log', files.daemonLog);
};

// Runs the Herdr mode and returns the exit code. Everything it starts is tracked in the run's
// LiveProcesses from its spawn, which stops it at the end and on SIGINT, SIGTERM or SIGHUP: a stray
// agent keeps spending model calls.
export const runHerdrMode = async (options: HerdrRunOptions): Promise<number> => {
  const { root, binary, place, dataDirectory, harnessesRoot, home, builder, builderModel } =
    options;
  const { runDirectory, workspace } = place;
  const installs = await findHarnesses(harnessesRoot);
  const coordinator = ompHarness(join(harnessesRoot, 'omp'));
  const layout = { runDirectory, workspace };
  const configurationFile = await prepareRun({
    root,
    binary,
    layout,
    dataDirectory,
    configuration: place.configuration,
    coordinator: 'omp',
    wake: 'herdr',
  });
  await writeBuilderModel(place.configuration, builderModel);
  const live = new LiveProcesses();
  // OpenCode detaches a daemon (opencode-pty) that no pane's process group holds: it runs from the
  // run directory, so the last sweep finds it.
  const settle = stopOnInterruption(live, () => stopProcessesUnder([runDirectory]));
  let opened: { server: HerdrServer; panes: Panes } | undefined;
  try {
    const server = await HerdrServer.start({ binary: installs.herdr, live });
    const { port, log } = await startDaemon({
      binary,
      dataDirectory,
      live,
      args: ['--config', configurationFile],
      env: { HERDR_SOCKET_PATH: server.socketPath() },
    });
    const applied = await applyRun({
      binary,
      configurationFile,
      layout,
      coordinator: 'omp',
      dataDirectory,
      port,
    });
    // The builder's HOME and its data folder, which holds only the link to the operator's OpenCode
    // login. Its command is not used: Herdr starts OpenCode's interface.
    await carryOut(
      withoutAppliedConfiguration(
        builder.plan({
          ...place,
          url: `http://127.0.0.1:${port}/mcp`,
          token: applied.tokens.builder,
          agent: 'builder',
          prompt: '',
        }),
        [applied.paths.coordinator, applied.paths.builder],
      ),
    );
    const panes = await openPanes(server, { place, installs, coordinator, builder });
    opened = { server, panes };
    console.log(
      `real run: Herdr panes ${panes.coordinator} (coordinator) and ${panes.builder} (builder), daemon on port ${port}`,
    );
    await startAgents(server, panes);
    await waitForBuilderConnection(server, panes, live);
    console.log('real run: builder connected to Ripple');
    const startedAt = new Date().toISOString();
    await server.prompt(panes.coordinator, coordinatorPrompt);
    const daemon = { binary, dataDirectory, port };
    const watch = await watchRun({
      server,
      panes,
      live,
      summaries: () => collectSummaries(daemon, applied.tokens.coordinator),
    });
    const finishedAt = new Date().toISOString();
    const last = await readPanes(server, panes);
    const records = {
      coordinator: recordRead(watch.records.coordinator, 'coordinator', last.coordinator),
      builder: recordRead(watch.records.builder, 'builder', last.builder),
    };
    const { summaries, messages } = await collectConversation(daemon, applied.tokens.coordinator);
    const checklist = checkHerdrRun(summaries, records, server.promptsSent());
    const passed = herdrRunPassed({ checklist, timedOut: watch.timedOut });
    const directory = passed
      ? join(root, 'docs', 'evidence', 'herdr-wake')
      : join(runDirectory, 'evidence');
    const temporary = { alias: tmpdir(), real: await realpath(tmpdir()) };
    const redaction = {
      ...runPlacesOf({
        checkout: root,
        harnesses: harnessesRoot,
        home,
        temporary,
        runFolder: server.home,
      }),
      secrets: [secretOf(applied.tokens.coordinator), secretOf(applied.tokens.builder)],
    };
    await writeEvidence({
      directory,
      messages,
      daemonLog: log(),
      redact: (text) => redactRun(text, redaction),
      evidence: {
        passed,
        timedOut: watch.timedOut,
        startedAt,
        finishedAt,
        versions: {
          ripple: (await run([binary, '--version'])).stdout.trim(),
          Herdr: `${await server.version()}, the release binary, run as an isolated headless server with a HOME of its own made for the run`,
          OMP: `${await versionOf(coordinator, runDirectory)} (coordinator), an isolated install with its own HOME, started with \`herdr agent start --kind omp -- --auto-approve\``,
          OpenCode: `${await versionOf(builder, runDirectory)} (builder), started with \`herdr agent start --kind opencode -- --auto --standalone\``,
          Bun: Bun.version,
          'Builder model': `${builderModel}, set in the run's own OpenCode config folder`,
          Isolation:
            "the server and every pane with a minimal environment and no SHELL; OMP with its own HOME and a daemon folder of the run's own; OpenCode with a HOME of its own and a data folder that holds only a link to the operator's login",
        },
        headers: {
          '.omp/mcp.json': applied.herdrHeaders.coordinator,
          'opencode.json': applied.herdrHeaders.builder,
        },
        checklist,
        summaries,
        panes,
        records,
        prompts: server.promptsSent(),
      },
    });
    console.log(
      passed
        ? 'real run passed: evidence in docs/evidence/herdr-wake'
        : `real run failed: evidence in ${directory}`,
    );
    return passed ? 0 : 1;
  } finally {
    if (opened !== undefined) {
      const { server, panes } = opened;
      await readPanes(server, panes)
        .then((texts) => writePaneCopies(runDirectory, texts))
        .catch(() => undefined);
    }
    await settle();
  }
};
