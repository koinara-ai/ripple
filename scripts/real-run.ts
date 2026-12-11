// The first increment's real run (issue #43): a coordinator in Claude Code and a builder in
// OpenCode, both real headless sessions, exchange a handover, a question, an answer and a result
// through a real `ripple serve`. Nothing here simulates a harness.
//
// Setup is configuration (issue #54): the run writes a ripple.toml (scripts/real-run-setup.ts)
// and runs `ripple config check` and `ripple apply` on it, which registers both agents, writes each
// harness configuration and installs the skill, as an operator would. Each harness plan is then
// carried out without the configuration it would write, so the sessions use what apply wrote.
//
// v1 wakes no idle session (ADR 0009), so the run plays the operator: it starts the coordinator,
// and starts the builder once the builder has work in its inbox, as an operator would.
//
// Evidence: a passing run replaces its pair's folder under docs/evidence/; a failing run writes its
// evidence to its own run directory only. Raw harness transcripts carry the operator's personal
// setup, so only curated transcripts are written (scripts/transcripts.ts), and every file is
// redacted of home paths and tokens.
//
// Isolation (issue #70): see scripts/headless-harnesses.ts.
//
// Usage: bun run real-run   (needs `opencode` on PATH and the coordinator's harness, logged in)
// RIPPLE_REAL_RUN_COORDINATOR picks the coordinator's harness: claude-code (default) or omp.
//   omp runs from an isolated install with its own HOME, never the operator's ~/.omp:
//     mkdir -p dist/harnesses/omp && cd dist/harnesses/omp && echo '{}' > package.json
//     bun add @oh-my-pi/pi-coding-agent && HOME="$PWD/home" ./node_modules/.bin/omp   # then /login
//   in the main checkout, where a worktree finds it too; RIPPLE_HARNESSES_DIR points elsewhere.
// RIPPLE_REAL_RUN_BUILDER_MODEL picks the builder's model (default github-copilot/claude-sonnet-5.5).
// Each pair writes its evidence to its own folder under docs/evidence/.

import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { $ } from 'bun';
import {
  carryOut,
  claudeCode,
  finishSession,
  type HeadlessHarness,
  harnessesDirectory,
  omp,
  ompBinaryIn,
  openCode,
  openCodeLoginIn,
  type Place,
  type Session,
  sessionGraceMilliseconds,
  startSession,
  stopSession,
  versionEnvironment,
} from './headless-harnesses';
import { LiveProcesses, stopOnInterruption } from './live-processes';
import {
  type CommandResult,
  commitFiles,
  gitCommonDirectory,
  run,
  runOrThrow,
  startRepository,
} from './processes';
import {
  builderConfigurationPath,
  type CoordinatorChoice,
  composeRippleToml,
  coordinatorChoiceOf,
  coordinatorConfigurationPath,
  findToken,
  withoutAppliedConfiguration,
} from './real-run-setup';
import { curatedTranscript, type RunPlaces, redactRun, secretOf } from './redaction';
import { connect, listPages, pagesOf, rippleEnvironment, startDaemon } from './ripple-daemon';
import { describeEnd, type SessionEnd } from './skill-grading';
import { renderOpenCodeTranscript } from './transcripts';

type MessageSummary = { id: string; kind: string; from: string; to: string; sent_at: string };

const root = join(import.meta.dir, '..');
const binary = join(root, 'dist', 'ripple');
const runDirectory = join(root, 'dist', 'real-run', new Date().toISOString().replaceAll(':', '-'));
const dataDirectory = join(runDirectory, 'data');
const workspace = join(runDirectory, 'workspace');
const harnessConfiguration = join(runDirectory, 'harness-config');
const builderModel =
  process.env.RIPPLE_REAL_RUN_BUILDER_MODEL ?? 'github-copilot/claude-sonnet-5.5';
const harnessesRoot = harnessesDirectory(await gitCommonDirectory(root), process.env);
const ompRoot = join(harnessesRoot, 'omp');
const ompBinary = ompBinaryIn(ompRoot);
const place: Place = { workspace, runDirectory, configuration: harnessConfiguration };
const limits = { timeoutMinutes: 25, graceMilliseconds: sessionGraceMilliseconds };
const home = homedir();
const builderHarness = openCode({ model: builderModel, login: openCodeLoginIn(home, process.env) });

const task = [
  'Implement slugify(text: string): string in src/slugify.ts and export it.',
  'Rules: lowercase; words joined by single hyphens; no leading or trailing hyphen; punctuation removed.',
  'Ask me before you decide how accented letters such as "é" or "ñ" are handled.',
  'Add tests in src/slugify.test.ts for every rule and run `bun test` in the workspace.',
  'Report back with a result reply in this conversation: the files you changed, the test command and its output.',
].join(' ');

const coordinatorPrompt = `You are the agent "coordinator" in Ripple, and your builder is the agent "builder".
Load the ripple skill and follow it.
1. Hand the builder this task in one note (with an idempotency key): ${task}
2. Then keep your turn open and wait for news with the ripple wait tool, again and again, until the builder's result has arrived. Never end your turn before that.
3. Answer every question the builder asks with an answer reply. Policy for accented letters: transliterate them to plain ASCII (é becomes e, ñ becomes n). For any other doubt, choose the simplest option and say why.
4. When the builder's result arrives, check its evidence by running bun test in this directory, then acknowledge the result.
5. Finish with one paragraph that reports the exchange: what you assigned, what was asked and answered, and what the result showed.
Edit no file yourself.`;

const builderPrompt = `You are the agent "builder" in Ripple, and your coordinator is the agent "coordinator".
Load the ripple skill and follow it.
Your coordinator has handed you work in your Ripple inbox: find it and do it in this directory.
When the task leaves a decision to the coordinator, ask it with a question reply to the handover note, then keep your turn open and wait for the answer with the ripple wait tool, again and again, before you decide.
When you are done, send a result reply to the handover note with its evidence: the files you changed, the test command you ran and its output.
Do not end your turn before your result is sent.`;

const prepareWorkspace = async () => {
  await mkdir(join(workspace, 'src'), { recursive: true });
  await writeFile(
    join(workspace, 'src', 'slugify.ts'),
    "export const slugify = (_text: string): string => {\n  throw new Error('not implemented');\n};\n",
  );
  await writeFile(
    join(workspace, 'README.md'),
    '# Workspace\n\nA small task for the Ripple real run.\n',
  );
  await startRepository(workspace);
  await commitFiles({
    workspace,
    author: 'ripple',
    message: 'chore: start workspace',
    files: ['src/slugify.ts', 'README.md'],
  });
};

// The coordinator's harness, and where its evidence is published.
type CoordinatorHarness = HeadlessHarness & { evidence: string; isolation: string };

const coordinatorHarnesses: Record<CoordinatorChoice, CoordinatorHarness> = {
  'claude-code': {
    ...claudeCode(['mcp__ripple', 'Skill', 'Read', 'Bash(bun test:*)']),
    evidence: 'first-increment',
    isolation:
      'minimal environment; Claude Code with --setting-sources project,local; OpenCode with its own config folder',
  },
  omp: {
    ...omp(ompRoot),
    evidence: 'omp-opencode',
    isolation:
      'minimal environment; OMP from an isolated install with its own HOME; OpenCode with its own config folder',
  },
};

const coordinatorChoice = coordinatorChoiceOf(process.env.RIPPLE_REAL_RUN_COORDINATOR);
const coordinatorHarness = coordinatorHarnesses[coordinatorChoice];
if (coordinatorChoice === 'omp' && !(await Bun.file(ompBinary).exists())) {
  throw new Error(
    'OMP is not installed for real runs: see the usage notes at the top of scripts/real-run.ts',
  );
}
const publishedEvidence = join(root, 'docs', 'evidence', coordinatorHarness.evidence);

// The run's setup as configuration (issue #54). Both tokens are read back from the files apply
// wrote: the coordinator's collects the conversation, and both are redacted from the evidence.
const layout = { runDirectory, workspace };
const appliedPaths = [
  coordinatorConfigurationPath(layout, coordinatorChoice),
  builderConfigurationPath(layout),
];

const applySetup = async (environment: { env: Record<string, string> }): Promise<void> => {
  const configurationFile = join(runDirectory, 'ripple.toml');
  await writeFile(
    configurationFile,
    composeRippleToml({ ...layout, coordinator: coordinatorChoice }),
  );
  await runOrThrow([binary, 'config', 'check', '--config', configurationFile]);
  await runOrThrow([binary, 'apply', '--config', configurationFile], environment);
};

const readAppliedTokens = async () => {
  const tokenAt = async (path: string, harness: CoordinatorChoice | 'opencode') =>
    findToken(JSON.parse(await readFile(path, 'utf8')), harness);
  return {
    coordinator: await tokenAt(
      coordinatorConfigurationPath(layout, coordinatorChoice),
      coordinatorChoice,
    ),
    builder: await tokenAt(builderConfigurationPath(layout), 'opencode'),
  };
};

const waitForHandover = async (port: number) => {
  const handoverTimeoutMilliseconds = 5 * 60 * 1000;
  const deadline = Date.now() + handoverTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const inbox = await run([binary, 'inspect', 'inbox', 'builder'], {
      env: rippleEnvironment(dataDirectory, port),
    });
    if (inbox.stdout.includes('coordinator')) {
      return true;
    }
    await Bun.sleep(2000);
  }
  return false;
};

const collectConversation = async (port: number, coordinatorToken: string) => {
  const client = await connect(`http://127.0.0.1:${port}/mcp`, coordinatorToken);
  try {
    const conversations = await listPages<{ conversation: string }>(
      pagesOf(client, 'conversations', {}),
      'conversations',
    );
    const summaries: MessageSummary[] = [];
    for (const { conversation } of conversations) {
      summaries.push(
        ...(await listPages<MessageSummary>(
          pagesOf(client, 'conversations', { conversation }),
          'messages',
        )),
      );
    }
    const messages = await Promise.all(
      summaries.map(
        async ({ id }) =>
          (
            await run([binary, 'inspect', 'message', id], {
              env: rippleEnvironment(dataDirectory, port),
            })
          ).stdout,
      ),
    );
    return { summaries, messages };
  } finally {
    await client.close();
  }
};

const checkFlow = (summaries: MessageSummary[]) => {
  const has = (kind: string, from: string, to: string) =>
    summaries.some(
      (message) => message.kind === kind && message.from === from && message.to === to,
    );
  return {
    'coordinator handed work to builder (note)': has('note', 'coordinator', 'builder'),
    'builder asked the coordinator (question)': has('question', 'builder', 'coordinator'),
    'coordinator answered (answer)': has('answer', 'coordinator', 'builder'),
    'builder delivered its result (result)': has('result', 'builder', 'coordinator'),
  };
};

const readTranscript = async (session: Session | undefined) =>
  session === undefined ? '' : await readFile(session.transcript, 'utf8');

type Evidence = {
  directory: string;
  passed: boolean;
  versions: Record<string, string>;
  flow: Record<string, boolean>;
  summaries: MessageSummary[];
  messages: string[];
  outcomes: Record<string, SessionEnd>;
  transcripts: { coordinator: string; builder: string };
  daemonLog: string;
  secrets: string[];
  testRun: CommandResult;
  startedAt: string;
  finishedAt: string;
};

const composeReadme = (evidence: Evidence) =>
  [
    `# Real run: ${coordinatorHarness.name} coordinator, OpenCode builder`,
    '',
    `Run from ${evidence.startedAt} to ${evidence.finishedAt}. Outcome: **${evidence.passed ? 'passed' : 'failed'}**.`,
    '',
    `A coordinator in ${coordinatorHarness.name} and a builder in OpenCode, both real headless sessions, exchanged messages through a real \`ripple serve\`, all started by \`scripts/real-run.ts\`. Nothing in this run is simulated. The script plays the operator: Ripple v0.1 wakes no idle session, so it starts the builder once the coordinator has handed it work.`,
    '',
    '## Versions',
    '',
    ...Object.entries(evidence.versions).map(([name, value]) => `- ${name}: ${value}`),
    '',
    '## The flow',
    '',
    ...Object.entries(evidence.flow).map(([step, done]) => `- [${done ? 'x' : ' '}] ${step}`),
    '',
    '| Sent at | Kind | From | To | Id |',
    '| --- | --- | --- | --- | --- |',
    ...evidence.summaries.map(
      (message) =>
        `| ${message.sent_at} | ${message.kind} | ${message.from} | ${message.to} | \`${message.id}\` |`,
    ),
    '',
    '## Sessions',
    '',
    ...Object.entries(evidence.outcomes).map(
      ([name, outcome]) => `- ${name}: ${describeEnd(outcome)}`,
    ),
    '',
    '## Files',
    '',
    '- `messages.md`: every message, as `ripple inspect message` prints it.',
    "- `coordinator.transcript.md`: the coordinator's session in Claude Code, curated: what it said, its Ripple calls and its workspace actions.",
    "- `builder.transcript.md`: the builder's session in OpenCode, curated the same way.",
    '- `daemon.log`: the daemon log on stderr.',
    '- `workspace-test-run.txt`: `bun test` in the workspace after the run.',
    "- `slugify.ts.txt` and `slugify.test.ts.txt`: the builder's work.",
    '',
    "Raw harness transcripts are never published: they carry the operator's personal setup.",
    '',
  ].join('\n');

const versionOf = async (harness: HeadlessHarness) =>
  (
    await run(harness.versionCommand, {
      cwd: runDirectory,
      environment: versionEnvironment(process.env, harness, runDirectory),
    })
  ).stdout.trim();

// The evidence names no folder of the operator's and shows neither agent's token, whole or in part.
const places: RunPlaces = {
  folders: [
    { path: root, name: 'repo' },
    { path: harnessesRoot, name: 'harnesses' },
  ],
  home,
};

const redactionOf = (evidence: Evidence) => ({ ...places, secrets: evidence.secrets });

const writeEvidence = async (evidence: Evidence) => {
  const write = (file: string, text: string) =>
    writeFile(join(evidence.directory, file), redactRun(text, redactionOf(evidence)));
  await rm(evidence.directory, { recursive: true, force: true });
  await mkdir(evidence.directory, { recursive: true });
  await write('README.md', composeReadme(evidence));
  await write(
    'messages.md',
    `# Messages\n\n${evidence.messages.map((message) => `\`\`\`text\n${message}\`\`\``).join('\n\n')}\n`,
  );
  await write(
    'coordinator.transcript.md',
    `# Coordinator (${coordinatorHarness.name})\n\n${curatedTranscript(evidence.transcripts.coordinator, (raw) => coordinatorHarness.render(raw, 'coordinator'), redactionOf(evidence))}\n`,
  );
  await write(
    'builder.transcript.md',
    `# Builder (OpenCode)\n\n${curatedTranscript(evidence.transcripts.builder, (raw) => renderOpenCodeTranscript(raw, 'builder'), redactionOf(evidence))}\n`,
  );
  await write('daemon.log', evidence.daemonLog);
  await write(
    'workspace-test-run.txt',
    `$ bun test\n${evidence.testRun.stdout}${evidence.testRun.stderr}exit ${evidence.testRun.exitCode}\n`,
  );
  for (const file of ['slugify.ts', 'slugify.test.ts']) {
    const work = await readFile(join(workspace, 'src', file), 'utf8').catch(() => '');
    await write(`${file}.txt`, work);
  }
};

await $`bun run build`.cwd(root).quiet();
await mkdir(dataDirectory, { recursive: true });
await mkdir(harnessConfiguration, { recursive: true });
await chmod(dataDirectory, 0o700);
await prepareWorkspace();
const live = new LiveProcesses();
const settle = stopOnInterruption(live, async () => {});
const { port, log, stop } = await startDaemon({ binary, dataDirectory, live });
const sessions: Session[] = [];
try {
  const environment = { env: rippleEnvironment(dataDirectory, port) };
  await applySetup(environment);
  const tokens = await readAppliedTokens();
  const url = `http://127.0.0.1:${port}/mcp`;
  const builderCommand = await carryOut(
    withoutAppliedConfiguration(
      builderHarness.plan({
        ...place,
        url,
        token: tokens.builder,
        agent: 'builder',
        prompt: builderPrompt,
      }),
      appliedPaths,
    ),
  );
  const coordinatorCommand = await carryOut(
    withoutAppliedConfiguration(
      coordinatorHarness.plan({
        ...place,
        url,
        token: tokens.coordinator,
        agent: 'coordinator',
        prompt: coordinatorPrompt,
      }),
      appliedPaths,
    ),
  );
  const startedAt = new Date().toISOString();
  console.log(
    `real run: ${coordinatorHarness.name} coordinator, daemon on port ${port}, workspace ${workspace}`,
  );
  const coordinator = startSession({
    name: 'coordinator',
    command: coordinatorCommand,
    place,
    environment: coordinatorHarness.environment(place),
    live,
  });
  sessions.push(coordinator);
  const handedOver = await waitForHandover(port);
  console.log(
    `real run: handover ${handedOver ? 'arrived, starting the builder' : 'never arrived'}`,
  );
  const builder = handedOver
    ? startSession({
        name: 'builder',
        command: builderCommand,
        place,
        environment: builderHarness.environment(place),
        live,
      })
    : undefined;
  if (builder !== undefined) {
    sessions.push(builder);
  }
  const [coordinatorOutcome, builderOutcome] = await Promise.all([
    finishSession(coordinator, limits),
    builder === undefined
      ? Promise.resolve<SessionEnd>({ kind: 'not started' })
      : finishSession(builder, limits),
  ]);
  const finishedAt = new Date().toISOString();
  const { summaries, messages } = await collectConversation(port, tokens.coordinator);
  const flow = checkFlow(summaries);
  const passed = Object.values(flow).every(Boolean);
  const coordinatorTranscript = await readTranscript(coordinator);
  await writeEvidence({
    directory: passed ? publishedEvidence : join(runDirectory, 'evidence'),
    passed,
    versions: {
      ripple: (await run([binary, '--version'])).stdout.trim(),
      [coordinatorHarness.name]: await versionOf(coordinatorHarness),
      OpenCode: await versionOf(builderHarness),
      Bun: Bun.version,
      'Coordinator model': /"model":"([^"]+)"/.exec(coordinatorTranscript)?.[1] ?? 'unknown',
      'Builder model': builderModel,
      Isolation: coordinatorHarness.isolation,
    },
    flow,
    summaries,
    messages,
    outcomes: { coordinator: coordinatorOutcome, builder: builderOutcome },
    transcripts: { coordinator: coordinatorTranscript, builder: await readTranscript(builder) },
    daemonLog: log(),
    secrets: [secretOf(tokens.coordinator), secretOf(tokens.builder)],
    testRun: await run(['bun', 'test'], { cwd: workspace }),
    startedAt,
    finishedAt,
  });
  console.log(
    passed
      ? `real run passed: evidence in docs/evidence/${coordinatorHarness.evidence}`
      : `real run failed: evidence in ${runDirectory}`,
  );
  process.exitCode = passed ? 0 : 1;
} finally {
  await Promise.all(sessions.map((session) => stopSession(session, sessionGraceMilliseconds)));
  await stop();
  await settle();
}
