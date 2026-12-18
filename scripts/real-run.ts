// The first increment's real run (issue #43): a coordinator in Claude Code and a builder in
// OpenCode, both real headless sessions, exchange a handover, a question, an answer and a result
// through a real `ripple serve`. Nothing here simulates a harness.
//
// Setup is configuration (issue #54): the run writes a ripple.toml (scripts/real-run-setup.ts)
// and runs `ripple config check` and `ripple apply` on it, which registers both agents, writes each
// harness configuration and installs the skill, as an operator would. Each harness plan is then
// carried out without the configuration it would write, so the sessions use what apply wrote.
//
// It runs in one of four modes, chosen by RIPPLE_REAL_RUN_WAKE; any other value is refused.
// Headless (unset): the sessions are headless and nothing wakes an idle one (ADR 0009), so the run
// plays the operator: it starts the coordinator, and starts the builder once the builder has work
// in its inbox, as an operator would.
// Herdr (RIPPLE_REAL_RUN_WAKE=herdr, scripts/herdr-run.ts): an OMP coordinator and an OpenCode
// builder run as interactive sessions, each in its own pane of an isolated Herdr server, and the
// ripple.toml says `[daemon] wake = "herdr"` (ADR 0022). The script prompts the coordinator once;
// every other turn begins with a pointer Ripple types into the agent's pane. The run passes when
// the four messages flowed, the result was acknowledged, each pane shows a pointer for its own
// agent only, and the script sent exactly one prompt. Its evidence is docs/evidence/herdr-wake/,
// with no pane transcript: only the pointer lines, the messages and the daemon log.
//
// Evidence: a passing run replaces its pair's folder under docs/evidence/; a failing run writes its
// evidence to its own run directory only. Raw harness transcripts carry the operator's personal
// setup, so only curated transcripts are written (scripts/transcripts.ts), and every file is
// redacted of home paths and tokens.
//
// Isolation (issue #70): see scripts/headless-harnesses.ts.
//
// Usage: bun run real-run   (needs the isolated OpenCode install and the coordinator's harness, logged in)
// OpenCode runs from an isolated install in dist/harnesses/opencode (bin/opencode, its own home/ and
//   data/), never the operator's: the operator logs in once with
//   env HOME=dist/harnesses/opencode/home XDG_DATA_HOME=dist/harnesses/opencode/data dist/harnesses/opencode/bin/opencode auth login --standalone
// RIPPLE_REAL_RUN_COORDINATOR picks the coordinator's harness: claude-code (default) or omp.
//   omp runs from an isolated install with its own HOME, never the operator's ~/.omp:
//     mkdir -p dist/harnesses/omp && cd dist/harnesses/omp && echo '{}' > package.json
//     bun add @oh-my-pi/pi-coding-agent && HOME="$PWD/home" ./node_modules/.bin/omp   # then /login
//   in the main checkout, where a worktree finds it too; RIPPLE_HARNESSES_DIR points elsewhere.
// RIPPLE_REAL_RUN_WAKE=herdr bun run real-run   (needs OMP as above, and Herdr)
//   Herdr is the release binary for this platform from github.com/herdrdev/herdr, v0.9.5, saved
//   as dist/harnesses/herdr/herdr (in RIPPLE_HARNESSES_DIR when set) and made executable. The
//   release publishes no checksums, and Herdr needs no login. The run gives its server a HOME of
//   its own under the temporary folder, removed at its end. RIPPLE_REAL_RUN_COORDINATOR must be
//   unset or omp in this mode.
// RIPPLE_REAL_RUN_WAKE=opencode bun run real-run   (scripts/opencode-run.ts, ADR 0037)
//   Two OpenCode sessions on one shared OpenCode service, waking through it. Needs OpenCode v2.5.1
//   in dist/harnesses/opencode: opencode-darwin-arm64.zip and SHA256SUMS from its GitHub release in
//   download/, the zip unpacked into bin/, and the install's own login (above). Run it alone, under
//   the host lock: sh scripts/host-lock.sh "$(git rev-parse --git-common-dir)/ripple-validate.lock" bun scripts/real-run.ts
// RIPPLE_REAL_RUN_WAKE=omp bun run real-run   (scripts/omp-run.ts, ADR 0043)
//   Two long-lived OMP sessions (RPC mode) with Ripple's OMP extension, waking through the
//   daemon's in-session route. Needs OMP as above (the installed version, logged in).
// RIPPLE_REAL_RUN_BUILDER_MODEL picks the builder's model (default github-copilot/claude-sonnet-5.5),
// and both agents' model in the OpenCode mode.
// Each pair writes its evidence to its own folder under docs/evidence/.

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  carryOut,
  claudeCode,
  finishSession,
  type HeadlessHarness,
  harnessesDirectory,
  omp,
  ompBinaryIn,
  openCode,
  type Place,
  type Session,
  sessionGraceMilliseconds,
  startSession,
  stopSession,
} from './headless-harnesses';
import { runHerdrMode } from './herdr-run';
import { LiveProcesses, stopOnInterruption } from './live-processes';
import { runOmpMode } from './omp-run';
import { runOpenCodeMode } from './opencode-run';
import { type CommandResult, gitCommonDirectory, run } from './processes';
import {
  checkFlow,
  collectConversation,
  type MessageSummary,
  messagesMarkdown,
} from './real-run-conversation';
import { applyRun, prepareRun, task, versionOf } from './real-run-preparation';
import {
  type CoordinatorChoice,
  coordinatorChoiceOf,
  herdrCoordinatorOf,
  wakeModeOf,
  withoutAppliedConfiguration,
} from './real-run-setup';
import { failedEvidenceIn, stageRun } from './real-run-staging';
import { curatedTranscript, type RunPlaces, redactRun, runPlacesOf, secretOf } from './redaction';
import { rippleEnvironment, startDaemon } from './ripple-daemon';
import { describeEnd, type SessionEnd } from './skill-grading';
import { renderOpenCodeTranscript } from './transcripts';

const root = join(import.meta.dir, '..');
const binary = join(root, 'dist', 'ripple');
const builderModel =
  process.env.RIPPLE_REAL_RUN_BUILDER_MODEL ?? 'github-copilot/claude-sonnet-5.5';
const harnessesRoot = harnessesDirectory(await gitCommonDirectory(root), process.env);
const ompRoot = join(harnessesRoot, 'omp');
const ompBinary = ompBinaryIn(ompRoot);
const limits = { timeoutMinutes: 25, graceMilliseconds: sessionGraceMilliseconds };
const home = homedir();
const builderHarness = openCode({
  model: builderModel,
  installRoot: join(harnessesRoot, 'opencode'),
});

// The OpenCode mode: one top-level catch prints what failed, without a stack, and exits 1.
if (wakeModeOf(process.env.RIPPLE_REAL_RUN_WAKE) === 'opencode') {
  try {
    process.exit(await runOpenCodeMode({ root, binary, harnessesRoot, home, model: builderModel }));
  } catch (error) {
    console.error(`opencode run failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

// The OMP mode: one top-level catch prints what failed, without a stack, and exits 1.
if (wakeModeOf(process.env.RIPPLE_REAL_RUN_WAKE) === 'omp') {
  try {
    process.exit(await runOmpMode({ root, binary, harnessesRoot, home }));
  } catch (error) {
    console.error(`omp run failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

// The Herdr mode and the headless mode work in a folder outside the checkout, removed at the end and
// on SIGINT, SIGTERM and SIGHUP; only a failed run's curated evidence stays in the checkout.
const staged = await stageRun();
const {
  runDirectory,
  workspace,
  dataDirectory,
  configuration: harnessConfiguration,
} = staged.places;
const place: Place = { workspace, runDirectory, configuration: harnessConfiguration };
const failedEvidence = failedEvidenceIn(root, new Date().toISOString().replaceAll(':', '-'));

// The Herdr mode: one top-level catch prints what failed, without a stack, and exits 1.
if (wakeModeOf(process.env.RIPPLE_REAL_RUN_WAKE) === 'herdr') {
  try {
    herdrCoordinatorOf(process.env.RIPPLE_REAL_RUN_COORDINATOR);
    process.exit(
      await runHerdrMode({
        root,
        binary,
        place,
        dataDirectory,
        harnessesRoot,
        home,
        builder: builderHarness,
        builderModel,
        failedEvidence,
        removeRun: staged.remove,
      }),
    );
  } catch (error) {
    console.error(`real run failed: ${error instanceof Error ? error.message : String(error)}`);
    await staged.remove();
    process.exit(1);
  }
}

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

const layout = { runDirectory, workspace };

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
    `- \`coordinator.transcript.md\`: the coordinator's session in ${coordinatorHarness.name}, curated: what it said, its Ripple calls and its workspace actions.`,
    "- `builder.transcript.md`: the builder's session in OpenCode, curated the same way.",
    '- `daemon.log`: the daemon log on stderr.',
    '- `workspace-test-run.txt`: `bun test` in the workspace after the run.',
    "- `slugify.ts.txt` and `slugify.test.ts.txt`: the builder's work.",
    '',
    "Raw harness transcripts are never published: they carry the operator's personal setup.",
    '',
  ].join('\n');

// The evidence names no folder of the operator's and shows neither agent's token, whole or in part.
const places: RunPlaces = runPlacesOf({
  checkout: root,
  harnesses: harnessesRoot,
  home,
  temporary: staged.temporary,
  runFolder: runDirectory,
});

const redactionOf = (evidence: Evidence) => ({ ...places, secrets: evidence.secrets });

const writeEvidence = async (evidence: Evidence) => {
  const write = (file: string, text: string) =>
    writeFile(join(evidence.directory, file), redactRun(text, redactionOf(evidence)));
  await rm(evidence.directory, { recursive: true, force: true });
  await mkdir(evidence.directory, { recursive: true });
  await write('README.md', composeReadme(evidence));
  await write('messages.md', messagesMarkdown(evidence.messages));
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

// A step that fails before the run's own try leaves no folder behind.
const orRemove = <Result>(step: Promise<Result>) =>
  step.catch(async (error: unknown) => {
    await staged.remove();
    throw error;
  });
const configurationFile = await orRemove(
  prepareRun({
    root,
    binary,
    layout,
    dataDirectory,
    configuration: harnessConfiguration,
    coordinator: coordinatorChoice,
  }),
);
const live = new LiveProcesses();
const settle = stopOnInterruption(live, staged.remove);
const { port, log, stop } = await orRemove(startDaemon({ binary, dataDirectory, live }));
const sessions: Session[] = [];
try {
  const { paths, tokens } = await applyRun({
    binary,
    configurationFile,
    layout,
    coordinator: coordinatorChoice,
    dataDirectory,
    port,
  });
  const appliedPaths = [paths.coordinator, paths.builder];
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
  const { summaries, messages } = await collectConversation(
    { binary, dataDirectory, port },
    tokens.coordinator,
  );
  const flow = checkFlow(summaries);
  const passed = Object.values(flow).every(Boolean);
  const coordinatorTranscript = await readTranscript(coordinator);
  await writeEvidence({
    directory: passed ? publishedEvidence : failedEvidence,
    passed,
    versions: {
      ripple: (await run([binary, '--version'])).stdout.trim(),
      [coordinatorHarness.name]: await versionOf(coordinatorHarness, runDirectory),
      OpenCode: await versionOf(builderHarness, runDirectory),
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
      : `real run failed: evidence in ${failedEvidence}`,
  );
  process.exitCode = passed ? 0 : 1;
} finally {
  await Promise.all(sessions.map((session) => stopSession(session, sessionGraceMilliseconds)));
  await stop();
  await settle();
}
