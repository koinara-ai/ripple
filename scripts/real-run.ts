// The first increment's real run (issue #43): a coordinator in Claude Code and a builder in
// OpenCode, both real headless sessions, exchange a handover, a question, an answer and a result
// through a real `ripple serve`. Nothing here simulates a harness. The evidence goes to
// docs/evidence/first-increment/, with home paths and tokens redacted.
//
// Usage: bun scripts/real-run.ts   (needs `claude` and `opencode` on PATH, logged in)

import { chmod, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { $ } from 'bun';

type CommandResult = { stdout: string; stderr: string; exitCode: number };

type MessageSummary = { id: string; kind: string; from: string; to: string; sent_at: string };

const root = join(import.meta.dir, '..');
const binary = join(root, 'dist', 'ripple');
const runDirectory = join(root, 'dist', 'real-run', new Date().toISOString().replaceAll(':', '-'));
const dataDirectory = join(runDirectory, 'data');
const workspace = join(runDirectory, 'workspace');
const evidenceDirectory = join(root, 'docs', 'evidence', 'first-increment');
const sessionTimeoutMs = 30 * 60 * 1000;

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
2. Then keep your turn open and wait for news with the ripple wait tool, again and again.
3. Answer every question the builder asks with an answer reply. Policy for accented letters: transliterate them to plain ASCII (é becomes e, ñ becomes n). For any other doubt, choose the simplest option and say why.
4. When the builder's result arrives, check its evidence by running bun test in this directory, then acknowledge the result.
5. Finish with one paragraph that reports the exchange: what you assigned, what was asked and answered, and what the result showed.
Edit no file yourself.`;

const builderPrompt = `You are the agent "builder" in Ripple, and your coordinator is the agent "coordinator".
Load the ripple skill and follow it.
Start by checking your Ripple inbox. Your coordinator hands you work there: if nothing has arrived yet, wait for it with the ripple wait tool, again and again.
Do the work in this directory. When the task leaves a decision to the coordinator, ask it with a question reply to the handover note and wait for the answer before you decide.
When you are done, send a result reply to the handover note with its evidence: the files you changed, the test command you ran and its output.
Then end your turn.`;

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

const runRipple = (args: string[], port: number) =>
  run([binary, ...args], { env: { RIPPLE_DATA_DIR: dataDirectory, RIPPLE_PORT: String(port) } });

const startDaemon = async () => {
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
  })();
  const port = await ready.promise;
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

const writeHarnessConfigurations = async (port: number, tokens: Record<string, string>) => {
  const url = `http://127.0.0.1:${port}/mcp`;
  const claudeConfiguration = join(runDirectory, 'coordinator.mcp.json');
  await writeFile(
    claudeConfiguration,
    JSON.stringify({
      mcpServers: {
        ripple: { type: 'http', url, headers: { Authorization: `Bearer ${tokens.coordinator}` } },
      },
    }),
    { mode: 0o600 },
  );
  await writeFile(
    join(workspace, 'opencode.json'),
    JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          ripple: { type: 'remote', url, headers: { Authorization: `Bearer ${tokens.builder}` } },
        },
      },
    }),
    { mode: 0o600 },
  );
  return claudeConfiguration;
};

const runCoordinator = (claudeConfiguration: string) =>
  run(
    [
      'claude',
      '-p',
      coordinatorPrompt,
      '--mcp-config',
      claudeConfiguration,
      '--strict-mcp-config',
      '--allowedTools',
      'mcp__ripple',
      'Skill',
      'Read',
      'Bash(bun test:*)',
      '--output-format',
      'stream-json',
      '--verbose',
    ],
    { cwd: workspace },
  );

const runBuilder = () =>
  run(['opencode', 'run', '--standalone', '--auto', '--format', 'json', builderPrompt], {
    cwd: workspace,
  });

const withTimeout = <Result>(work: Promise<Result>, label: string) =>
  Promise.race([
    work,
    Bun.sleep(sessionTimeoutMs).then(() => {
      throw new Error(`${label} did not finish within ${sessionTimeoutMs / 60000} minutes`);
    }),
  ]);

const collectConversation = async (port: number, coordinatorToken: string) => {
  const client = new Client({ name: 'real-run-evidence', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${coordinatorToken}` } },
    }),
  );
  const listing = await client.callTool({ name: 'conversations', arguments: {} });
  const conversations = ((listing.structuredContent as { conversations?: unknown } | undefined)
    ?.conversations ?? []) as {
    conversation: string;
  }[];
  const summaries: MessageSummary[] = [];
  for (const { conversation } of conversations) {
    const detail = await client.callTool({ name: 'conversations', arguments: { conversation } });
    summaries.push(
      ...(((detail.structuredContent as { messages?: unknown } | undefined)?.messages ??
        []) as MessageSummary[]),
    );
  }
  await client.close();
  const messages = await Promise.all(
    summaries.map(async ({ id }) => (await runRipple(['inspect', 'message', id], port)).stdout),
  );
  return { summaries, messages };
};

const redact = (text: string) =>
  text
    .replaceAll(homedir(), '~')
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

const writeEvidence = async (evidence: {
  versions: Record<string, string>;
  flow: Record<string, boolean>;
  summaries: MessageSummary[];
  messages: string[];
  coordinator: CommandResult;
  builder: CommandResult;
  daemonLog: string;
  testRun: CommandResult;
  startedAt: string;
  finishedAt: string;
}) => {
  await rm(evidenceDirectory, { recursive: true, force: true });
  await mkdir(evidenceDirectory, { recursive: true });
  const passed = Object.values(evidence.flow).every(Boolean);
  const readme = [
    '# First increment: real run',
    '',
    `Run from ${evidence.startedAt} to ${evidence.finishedAt}. Outcome: **${passed ? 'passed' : 'failed'}**.`,
    '',
    'A coordinator in Claude Code and a builder in OpenCode, both real headless sessions with their default models, exchanged messages through a real `ripple serve` started by `scripts/real-run.ts`. Nothing in this run is simulated.',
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
      (m) => `| ${m.sent_at} | ${m.kind} | ${m.from} | ${m.to} | \`${m.id}\` |`,
    ),
    '',
    '## Files',
    '',
    '- `messages.md`: every message, as `ripple inspect message` prints it.',
    '- `coordinator.claude-code.jsonl`: the coordinator session, Claude Code `stream-json`.',
    '- `builder.opencode.jsonl`: the builder session, OpenCode `--format json`.',
    '- `daemon.log`: the daemon log on stderr.',
    '- `workspace-test-run.txt`: `bun test` in the workspace after the run.',
    '',
  ].join('\n');
  await writeFile(join(evidenceDirectory, 'README.md'), redact(readme));
  await writeFile(
    join(evidenceDirectory, 'messages.md'),
    redact(
      `# Messages\n\n${evidence.messages.map((message) => `\`\`\`text\n${message}\`\`\``).join('\n\n')}\n`,
    ),
  );
  await writeFile(
    join(evidenceDirectory, 'coordinator.claude-code.jsonl'),
    redact(evidence.coordinator.stdout),
  );
  await writeFile(
    join(evidenceDirectory, 'builder.opencode.jsonl'),
    redact(evidence.builder.stdout),
  );
  await writeFile(join(evidenceDirectory, 'daemon.log'), redact(evidence.daemonLog));
  await writeFile(
    join(evidenceDirectory, 'workspace-test-run.txt'),
    redact(
      `$ bun test\n${evidence.testRun.stdout}${evidence.testRun.stderr}exit ${evidence.testRun.exitCode}\n`,
    ),
  );
  await copyFile(join(workspace, 'src', 'slugify.ts'), join(evidenceDirectory, 'slugify.ts.txt'));
  return passed;
};

await $`bun run build`.cwd(root).quiet();
await mkdir(dataDirectory, { recursive: true });
await chmod(dataDirectory, 0o700);
await prepareWorkspace();
const { port, daemon, log } = await startDaemon();
const tokens = {
  coordinator: (await runRipple(['agent', 'add', 'coordinator'], port)).stdout.trim(),
  builder: (await runRipple(['agent', 'add', 'builder'], port)).stdout.trim(),
};
await run([
  binary,
  'skill',
  'install',
  '--dir',
  join(workspace, '.claude', 'skills'),
  '--dir',
  join(workspace, '.agents', 'skills'),
]);
const claudeConfiguration = await writeHarnessConfigurations(port, tokens);
const startedAt = new Date().toISOString();
console.log(`real run: daemon on port ${port}, workspace ${workspace}`);
const [coordinator, builder] = await Promise.all([
  withTimeout(runCoordinator(claudeConfiguration), 'the coordinator session'),
  withTimeout(runBuilder(), 'the builder session'),
]);
const finishedAt = new Date().toISOString();
const { summaries, messages } = await collectConversation(port, tokens.coordinator);
const testRun = await run(['bun', 'test'], { cwd: workspace });
const versions = {
  ripple: (await run([binary, '--version'])).stdout.trim(),
  'Claude Code': (await run(['claude', '--version'])).stdout.trim(),
  OpenCode: (await run(['opencode', '--version'])).stdout.trim(),
  Bun: Bun.version,
};
daemon.kill('SIGTERM');
await daemon.exited;
const passed = await writeEvidence({
  versions,
  flow: checkFlow(summaries),
  summaries,
  messages,
  coordinator,
  builder,
  daemonLog: log(),
  testRun,
  startedAt,
  finishedAt,
});
console.log(`real run ${passed ? 'passed' : 'failed'}: evidence in ${evidenceDirectory}`);
process.exitCode = passed ? 0 : 1;
await readFile(join(evidenceDirectory, 'README.md'), 'utf8').then((readme) => console.log(readme));
