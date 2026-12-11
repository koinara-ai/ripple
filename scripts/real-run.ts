// The first increment's real run (issue #43): a coordinator in Claude Code and a builder in
// OpenCode, both real headless sessions, exchange a handover, a question, an answer and a result
// through a real `ripple serve`. Nothing here simulates a harness.
//
// v1 wakes no idle session (ADR 0009), so the run plays the operator: it starts the coordinator,
// and starts the builder once the builder has work in its inbox, as an operator would.
//
// Evidence: a passing run replaces its pair's folder under docs/evidence/; a failing run writes its
// evidence to its own run directory only. Raw harness transcripts carry the operator's personal
// setup, so only curated transcripts are written (scripts/transcripts.ts), and every file is
// redacted of home paths and tokens.
//
// Isolation (issue #70): the sessions see neither the operator's environment nor their personal
// harness setup. Each gets a minimal environment (scripts/harness-environment.ts), so no session
// token, plugin directory or model choice of the shell that starts the run leaks in. Claude Code
// loads project and local settings only (no user plugins, skills or hooks), and OpenCode gets a
// config folder of its own and an explicit model, keeping only its stored provider login.
//
// Usage: bun run real-run   (needs `opencode` on PATH and the coordinator's harness, logged in)
// RIPPLE_REAL_RUN_COORDINATOR picks the coordinator's harness: claude-code (default) or omp.
//   omp runs from an isolated install with its own HOME, never the operator's ~/.omp:
//     mkdir -p dist/harnesses/omp && cd dist/harnesses/omp && echo '{}' > package.json
//     bun add @oh-my-pi/pi-coding-agent && HOME="$PWD/home" ./node_modules/.bin/omp   # then /login
// RIPPLE_REAL_RUN_BUILDER_MODEL picks the builder's model (default github-copilot/claude-sonnet-5.5).
// Each pair writes its evidence to its own folder under docs/evidence/.

import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { $, type Subprocess } from 'bun';
import { harnessEnvironment } from './harness-environment';
import {
  renderClaudeCodeTranscript,
  renderOmpTranscript,
  renderOpenCodeTranscript,
} from './transcripts';

type CommandResult = { stdout: string; stderr: string; exitCode: number };

type MessageSummary = { id: string; kind: string; from: string; to: string; sent_at: string };

type Session = { name: string; process: Subprocess; transcript: string };

type SessionOutcome =
  | { kind: 'exited'; exitCode: number }
  | { kind: 'timed out' }
  | { kind: 'not started' };

const root = join(import.meta.dir, '..');
const binary = join(root, 'dist', 'ripple');
const runDirectory = join(root, 'dist', 'real-run', new Date().toISOString().replaceAll(':', '-'));
const dataDirectory = join(runDirectory, 'data');
const workspace = join(runDirectory, 'workspace');
const harnessConfiguration = join(runDirectory, 'harness-config');
const builderModel =
  process.env.RIPPLE_REAL_RUN_BUILDER_MODEL ?? 'github-copilot/claude-sonnet-5.5';
const ompRoot = join(root, 'dist', 'harnesses', 'omp');
const ompBinary = join(ompRoot, 'node_modules', '.bin', 'omp');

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

const run = async (
  command: string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
) => {
  const child = Bun.spawn(command, {
    cwd: options.cwd ?? root,
    env: { ...process.env, ...options.env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode } satisfies CommandResult;
};

const runOrThrow = async (
  command: string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
) => {
  const result = await run(command, options);
  if (result.exitCode !== 0) {
    throw new Error(`${command.join(' ')} exited ${result.exitCode}: ${result.stderr}`);
  }
  return result;
};

const rippleEnvironment = (port: number) => ({
  RIPPLE_DATA_DIR: dataDirectory,
  RIPPLE_PORT: String(port),
});

const startDaemon = async () => {
  const readyTimeoutMilliseconds = 30_000;
  const daemon = Bun.spawn([binary, 'serve', '--port', '0', '--data-dir', dataDirectory], {
    stdout: 'ignore',
    stderr: 'pipe',
  });
  const decoder = new TextDecoder();
  const ready = Promise.withResolvers<number>();
  let log = '';
  void (async () => {
    for await (const chunk of daemon.stderr) {
      log += decoder.decode(chunk, { stream: true });
      const match = /serving http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(log);
      if (match) {
        ready.resolve(Number(match[1]));
      }
    }
    ready.reject(new Error(`ripple serve exited before it was ready:\n${log}`));
  })();
  const timer = setTimeout(
    () => ready.reject(new Error(`ripple serve was not ready within 30 s:\n${log}`)),
    readyTimeoutMilliseconds,
  );
  const port = await ready.promise.finally(() => clearTimeout(timer));
  return { port, daemon, log: () => log };
};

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
  await $`git init -q && git add -A && git -c user.name=ripple -c user.email=ripple@example.invalid commit -qm "chore: start workspace"`.cwd(
    workspace,
  );
};

// The coordinator's harness: how it is configured and started, and how its transcript is curated.
type CoordinatorHarness = {
  name: string;
  evidence: string;
  version: string[];
  isolation: string;
  environment: Record<string, string>;
  start: (url: string, token: string) => Promise<string[]>;
  render: (raw: string, agent: string) => string;
};

const mcpServers = (url: string, token: string) =>
  JSON.stringify({
    mcpServers: { ripple: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } },
  });

const coordinatorHarnesses: Record<string, CoordinatorHarness> = {
  'claude-code': {
    name: 'Claude Code',
    evidence: 'first-increment',
    version: ['claude', '--version'],
    isolation:
      'minimal environment; Claude Code with --setting-sources project,local; OpenCode with its own config folder',
    environment: {},
    start: async (url, token) => {
      const configuration = join(runDirectory, 'coordinator.mcp.json');
      await writeFile(configuration, mcpServers(url, token), { mode: 0o600 });
      return [
        'claude',
        '-p',
        coordinatorPrompt,
        '--mcp-config',
        configuration,
        '--strict-mcp-config',
        '--setting-sources',
        'project,local',
        '--allowedTools',
        'mcp__ripple',
        'Skill',
        'Read',
        'Bash(bun test:*)',
        '--output-format',
        'stream-json',
        '--verbose',
      ];
    },
    render: renderClaudeCodeTranscript,
  },
  // OMP reads project MCP servers from .omp/mcp.json, which outranks the builder's opencode.json.
  omp: {
    name: 'OMP',
    evidence: 'omp-opencode',
    version: [ompBinary, '--version'],
    isolation:
      'minimal environment; OMP from an isolated install with its own HOME; OpenCode with its own config folder',
    environment: { HOME: join(ompRoot, 'home') },
    start: async (url, token) => {
      await mkdir(join(workspace, '.omp'), { recursive: true });
      await writeFile(join(workspace, '.omp', 'mcp.json'), mcpServers(url, token), { mode: 0o600 });
      return [
        ompBinary,
        '-p',
        '--mode',
        'json',
        '--no-session',
        '--cwd',
        workspace,
        coordinatorPrompt,
      ];
    },
    render: renderOmpTranscript,
  },
};

const coordinatorChoice = process.env.RIPPLE_REAL_RUN_COORDINATOR ?? 'claude-code';
const coordinatorHarness = coordinatorHarnesses[coordinatorChoice];
if (coordinatorHarness === undefined) {
  throw new Error(
    `RIPPLE_REAL_RUN_COORDINATOR must be claude-code or omp, not "${coordinatorChoice}"`,
  );
}
if (coordinatorChoice === 'omp' && !(await Bun.file(ompBinary).exists())) {
  throw new Error(
    'OMP is not installed for real runs: see the usage notes at the top of scripts/real-run.ts',
  );
}
const publishedEvidence = join(root, 'docs', 'evidence', coordinatorHarness.evidence);

const writeBuilderConfiguration = async (url: string, token: string) => {
  await writeFile(
    join(workspace, 'opencode.json'),
    JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          ripple: { type: 'remote', url, headers: { Authorization: `Bearer ${token}` } },
        },
      },
    }),
    { mode: 0o600 },
  );
};

// Each session writes its raw transcript into the run directory (never the repository) as it runs.
const startSession = (
  name: string,
  command: string[],
  environment: Record<string, string> = {},
): Session => {
  const transcript = join(runDirectory, `${name}.jsonl`);
  const child = Bun.spawn(command, {
    cwd: workspace,
    // OpenCode finds its project (opencode.json, .agents/skills) from PWD, not the process cwd.
    env: harnessEnvironment(process.env, {
      PWD: workspace,
      XDG_CONFIG_HOME: harnessConfiguration,
      ...environment,
    }),
    stdout: Bun.file(transcript),
    stderr: Bun.file(join(runDirectory, `${name}.stderr.log`)),
  });
  return { name, process: child, transcript };
};

const stopSession = async (session: Session) => {
  const graceMilliseconds = 10_000;
  session.process.kill('SIGTERM');
  const stopped = await Promise.race([
    session.process.exited.then(() => true),
    Bun.sleep(graceMilliseconds).then(() => false),
  ]);
  if (!stopped) {
    session.process.kill('SIGKILL');
    await session.process.exited;
  }
};

const finishSession = async (session: Session): Promise<SessionOutcome> => {
  const sessionTimeoutMilliseconds = 25 * 60 * 1000;
  const timedOut = Promise.withResolvers<'timed out'>();
  const timer = setTimeout(() => timedOut.resolve('timed out'), sessionTimeoutMilliseconds);
  const outcome = await Promise.race([session.process.exited, timedOut.promise]);
  clearTimeout(timer);
  if (outcome === 'timed out') {
    console.log(`${session.name}: no end within 25 minutes, stopping it`);
    await stopSession(session);
    return { kind: 'timed out' };
  }
  return { kind: 'exited', exitCode: outcome };
};

const waitForHandover = async (port: number) => {
  const handoverTimeoutMilliseconds = 5 * 60 * 1000;
  const deadline = Date.now() + handoverTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const inbox = await run([binary, 'inspect', 'inbox', 'builder'], {
      env: rippleEnvironment(port),
    });
    if (inbox.stdout.includes('coordinator')) {
      return true;
    }
    await Bun.sleep(2000);
  }
  return false;
};

const callTool = async (client: Client, name: string, args: Record<string, unknown>) =>
  ((await client.callTool({ name, arguments: args })).structuredContent ?? {}) as Record<
    string,
    unknown
  >;

const listPages = async <Item>(
  client: Client,
  name: string,
  args: Record<string, unknown>,
  field: string,
) => {
  const items: Item[] = [];
  let cursor: unknown;
  do {
    const page = await callTool(client, name, cursor === undefined ? args : { ...args, cursor });
    items.push(...((page[field] ?? []) as Item[]));
    cursor = page.next_cursor;
  } while (cursor !== undefined);
  return items;
};

const collectConversation = async (port: number, coordinatorToken: string) => {
  const client = new Client({ name: 'real-run-evidence', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${coordinatorToken}` } },
    }),
  );
  try {
    const conversations = await listPages<{ conversation: string }>(
      client,
      'conversations',
      {},
      'conversations',
    );
    const summaries: MessageSummary[] = [];
    for (const { conversation } of conversations) {
      summaries.push(
        ...(await listPages<MessageSummary>(client, 'conversations', { conversation }, 'messages')),
      );
    }
    const messages = await Promise.all(
      summaries.map(
        async ({ id }) =>
          (await run([binary, 'inspect', 'message', id], { env: rippleEnvironment(port) })).stdout,
      ),
    );
    return { summaries, messages };
  } finally {
    await client.close();
  }
};

// Home paths appear as paths and as Claude Code's project slugs, where every other character is '-'.
const redact = (text: string) =>
  text
    .replaceAll(homedir(), '~')
    .replaceAll(homedir().replace(/[^A-Za-z0-9]/g, '-'), '-~')
    .replaceAll(/rp[lo]_[A-Za-z0-9_-]{43}/g, (token) => `${token.slice(0, 4)}<redacted>`);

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

const describeOutcome = (outcome: SessionOutcome) =>
  outcome.kind === 'exited' ? `exit ${outcome.exitCode}` : outcome.kind;

type Evidence = {
  directory: string;
  passed: boolean;
  versions: Record<string, string>;
  flow: Record<string, boolean>;
  summaries: MessageSummary[];
  messages: string[];
  outcomes: Record<string, SessionOutcome>;
  transcripts: { coordinator: string; builder: string };
  daemonLog: string;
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
      ([name, outcome]) => `- ${name}: ${describeOutcome(outcome)}`,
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

const writeEvidence = async (evidence: Evidence) => {
  const write = (file: string, text: string) =>
    writeFile(join(evidence.directory, file), redact(text));
  await rm(evidence.directory, { recursive: true, force: true });
  await mkdir(evidence.directory, { recursive: true });
  await write('README.md', composeReadme(evidence));
  await write(
    'messages.md',
    `# Messages\n\n${evidence.messages.map((message) => `\`\`\`text\n${message}\`\`\``).join('\n\n')}\n`,
  );
  await write(
    'coordinator.transcript.md',
    `# Coordinator (${coordinatorHarness.name})\n\n${coordinatorHarness.render(evidence.transcripts.coordinator, 'coordinator')}\n`,
  );
  await write(
    'builder.transcript.md',
    `# Builder (OpenCode)\n\n${renderOpenCodeTranscript(evidence.transcripts.builder, 'builder')}\n`,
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
const { port, daemon, log } = await startDaemon();
const sessions: Session[] = [];
try {
  const environment = { env: rippleEnvironment(port) };
  const tokens = {
    coordinator: (
      await runOrThrow([binary, 'agent', 'add', 'coordinator'], environment)
    ).stdout.trim(),
    builder: (await runOrThrow([binary, 'agent', 'add', 'builder'], environment)).stdout.trim(),
  };
  await runOrThrow([
    binary,
    'skill',
    'install',
    '--dir',
    join(workspace, '.claude', 'skills'),
    '--dir',
    join(workspace, '.agents', 'skills'),
  ]);
  const url = `http://127.0.0.1:${port}/mcp`;
  await writeBuilderConfiguration(url, tokens.builder);
  const coordinatorCommand = await coordinatorHarness.start(url, tokens.coordinator);
  const startedAt = new Date().toISOString();
  console.log(
    `real run: ${coordinatorHarness.name} coordinator, daemon on port ${port}, workspace ${workspace}`,
  );
  const coordinator = startSession(
    'coordinator',
    coordinatorCommand,
    coordinatorHarness.environment,
  );
  sessions.push(coordinator);
  const handedOver = await waitForHandover(port);
  console.log(
    `real run: handover ${handedOver ? 'arrived, starting the builder' : 'never arrived'}`,
  );
  const builder = handedOver
    ? startSession('builder', [
        'opencode',
        'run',
        '--standalone',
        '--auto',
        '--format',
        'json',
        '--model',
        builderModel,
        builderPrompt,
      ])
    : undefined;
  if (builder !== undefined) {
    sessions.push(builder);
  }
  const [coordinatorOutcome, builderOutcome] = await Promise.all([
    finishSession(coordinator),
    builder === undefined
      ? Promise.resolve<SessionOutcome>({ kind: 'not started' })
      : finishSession(builder),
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
      [coordinatorHarness.name]: (await run(coordinatorHarness.version)).stdout.trim(),
      OpenCode: (await run(['opencode', '--version'])).stdout.trim(),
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
  await Promise.all(
    sessions.filter((session) => session.process.exitCode === null).map(stopSession),
  );
  daemon.kill('SIGTERM');
  await daemon.exited;
}
