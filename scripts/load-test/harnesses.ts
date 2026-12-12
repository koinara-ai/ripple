import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { fetchDirectly } from '@/shared/tests/e2e/fetchDirectly';
import { harnessEnvironment } from '../harness-environment';
import { endGroup, sessionGraceMilliseconds } from '../headless-harnesses';
import { track } from './children';
import { describeSession, type Session } from './harness-transcripts';
import { workersFor } from './options';
import { agentNames, type RunSettings } from './plans';
import { saveResult } from './result-files';
import type { RunResult } from './results';
import { LoadRun } from './run';
import { steadyPlans } from './scenarios';

// Scenario 8 of issue #52: a real Claude Code coordinator and a real OpenCode builder, both
// headless, exchange a question, an answer and a note through a daemon that carries a steady
// synthetic load. Their raw transcripts stay in the run folder: they hold the operator's setup.
// Isolation follows scripts/real-run.ts: a minimal environment, Claude Code with project and local
// settings only, OpenCode with a config folder of its own.

const builderModel =
  process.env.RIPPLE_LOAD_TEST_BUILDER_MODEL ?? 'github-copilot/claude-sonnet-5.5';

const coordinatorPrompt = `You are the agent "coordinator" in Ripple, and the agent "builder" is waiting for you.
Load the ripple skill and follow it.
1. Send builder a question, with an idempotency key: "What is 17 multiplied by 23? Answer with an answer reply that holds only the number."
2. Keep your turn open: wait for news with the ripple wait tool, again and again, until builder's answer has arrived.
3. Reply to the answer with a note that says "Thanks, received <the number>."
4. Finish with one sentence that gives the number you received.
Edit no file.`;

const builderPrompt = `You are the agent "builder" in Ripple, and your coordinator is the agent "coordinator".
Load the ripple skill and follow it.
1. Wait for news with the ripple wait tool, again and again, until the coordinator's question arrives.
2. Answer it with an answer reply.
3. Wait again, again and again, until the coordinator's thank-you note arrives, then acknowledge it.
4. Finish with one sentence.
Edit no file.`;

const readCommandOutput = async (command: string[]) => {
  const child = Bun.spawn(command, { stdout: 'pipe', stderr: 'ignore' });
  const [stdout] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  return stdout.trim();
};

const earlyExitSeconds = 30;

const runSession = async (
  run: LoadRun,
  name: string,
  command: string[],
  workspace: string,
  folder: string,
): Promise<Session> => {
  const transcript = join(folder, `${name}.jsonl`);
  const started = performance.now();
  const child = track(
    Bun.spawn(command, {
      cwd: workspace,
      env: harnessEnvironment(process.env, {
        PWD: workspace,
        XDG_CONFIG_HOME: join(folder, 'harness-config'),
      }),
      stdin: 'ignore',
      stdout: Bun.file(transcript),
      stderr: Bun.file(join(folder, `${name}.stderr.log`)),
      detached: true,
    }),
    sessionGraceMilliseconds,
  );
  run.adoptSession(child);
  const limitMilliseconds = 15 * 60 * 1000;
  const timedOut = Promise.withResolvers<'timed out'>();
  const timer = setTimeout(() => timedOut.resolve('timed out'), limitMilliseconds);
  const exitCode = await Promise.race([child.exited, timedOut.promise]);
  clearTimeout(timer);
  // The harness leads its process group: ending the group also ends the shells and servers an
  // --auto session started, which outlive the harness itself.
  await endGroup(child.pid, sessionGraceMilliseconds);
  const seconds = (performance.now() - started) / 1000;
  // A session that exits with an error before doing any work could not run, as when its harness
  // is not logged in: that fails the run, like a harness missing from PATH.
  if (exitCode !== 'timed out' && exitCode !== 0 && seconds < earlyExitSeconds) {
    throw new Error(
      `the ${name} session exited ${exitCode} after ${seconds.toFixed(1)} s: see ${name}.stderr.log`,
    );
  }
  return {
    exitCode,
    seconds,
    transcript: await readFile(transcript, 'utf8').catch(() => ''),
  };
};

const listConversationMessageIds = async (url: string, token: string) => {
  const client = new Client({ name: 'ripple-load-test-evidence', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      fetch: fetchDirectly,
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  try {
    const listed = (await client.callTool({ name: 'conversations', arguments: {} }))
      .structuredContent as { conversations: { conversation: string }[] };
    const ids: string[] = [];
    for (const { conversation } of listed.conversations) {
      const page = (await client.callTool({ name: 'conversations', arguments: { conversation } }))
        .structuredContent as { messages: { id: string }[] };
      ids.push(...page.messages.map((message) => message.id));
    }
    return ids;
  } finally {
    await client.close();
  }
};

const prepareWorkspace = async (run: LoadRun, folder: string, workspace: string) => {
  await mkdir(join(folder, 'harness-config'), { recursive: true });
  await mkdir(workspace, { recursive: true });
  // Without the skill the sessions would not know Ripple, and the run would measure nothing.
  const install = Bun.spawn(
    [
      run.settings.options.binary,
      'skill',
      'install',
      '--dir',
      join(workspace, '.claude', 'skills'),
      '--dir',
      join(workspace, '.agents', 'skills'),
    ],
    { stdout: 'ignore', stderr: 'pipe' },
  );
  const [installErrors, installExit] = await Promise.all([
    new Response(install.stderr).text(),
    install.exited,
  ]);
  if (installExit !== 0) {
    throw new Error(`ripple skill install exited ${installExit}: ${installErrors.trim()}`);
  }
  const header = (name: string) => ({ Authorization: `Bearer ${run.tokenOf(name)}` });
  const coordinatorConfiguration = join(folder, 'coordinator.mcp.json');
  await writeFile(
    coordinatorConfiguration,
    JSON.stringify({
      mcpServers: { ripple: { type: 'http', url: run.mcpUrl(), headers: header('coordinator') } },
    }),
    { mode: 0o600 },
  );
  await writeFile(
    join(workspace, 'opencode.json'),
    JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: { ripple: { type: 'remote', url: run.mcpUrl(), headers: header('builder') } },
      },
    }),
    { mode: 0o600 },
  );
  return coordinatorConfiguration;
};

// Both sessions run beside each other. If one cannot run, the other is killed: it would spend
// model calls on an exchange that cannot happen.
const runSessions = async (
  run: LoadRun,
  coordinatorConfiguration: string,
  workspace: string,
  folder: string,
) => {
  // The coordinator starts 3 s after the builder: a builder that failed by then stops it starting.
  const failure = new AbortController();
  const killOthersOnFailure = (session: Promise<Session>) =>
    session.catch((error: unknown) => {
      failure.abort(error);
      run.killSessions();
      throw error;
    });
  const builder = killOthersOnFailure(
    runSession(
      run,
      'builder',
      [
        'opencode',
        'run',
        '--standalone',
        '--auto',
        '--format',
        'json',
        '--model',
        builderModel,
        builderPrompt,
      ],
      workspace,
      folder,
    ),
  );
  const coordinator = killOthersOnFailure(
    Bun.sleep(3_000).then(() => {
      failure.signal.throwIfAborted();
      return runSession(
        run,
        'coordinator',
        [
          'claude',
          '-p',
          coordinatorPrompt,
          '--mcp-config',
          coordinatorConfiguration,
          '--strict-mcp-config',
          '--setting-sources',
          'project,local',
          '--allowedTools',
          'mcp__ripple',
          'Skill',
          '--output-format',
          'stream-json',
          '--verbose',
        ],
        workspace,
        folder,
      );
    }),
  );
  const [built, coordinated] = await Promise.allSettled([builder, coordinator]);
  if (built.status === 'rejected') {
    throw built.reason;
  }
  if (coordinated.status === 'rejected') {
    throw coordinated.reason;
  }
  return [built.value, coordinated.value] as const;
};

// When each message of the exchange was sent, read and acknowledged, as the operator API shows.
const describeExchange = async (run: LoadRun) => {
  const ids = await listConversationMessageIds(run.mcpUrl(), run.tokenOf('coordinator')).catch(
    () => [],
  );
  const messages = [];
  for (const id of ids) {
    const shown = await run.operate('GET', `/operator/messages/${id}`);
    const message = shown.body.message as Record<string, string>;
    const readAt = shown.body.read_at as string | undefined;
    messages.push({
      kind: message.kind,
      from: message.from,
      to: message.to,
      sentAt: message.sent_at,
      readAt,
      acknowledgedAt: shown.body.acknowledged_at,
      secondsToRead:
        readAt === undefined
          ? undefined
          : (Date.parse(readAt) - Date.parse(message.sent_at ?? '')) / 1000,
    });
  }
  return messages;
};

export const harnesses = async (settings: RunSettings): Promise<RunResult> => {
  const names = agentNames('agent', settings.agents);
  const folder = join(settings.options.out, settings.label);
  const workspace = join(folder, 'workspace');
  const run = await LoadRun.open(
    settings,
    [...names, 'coordinator', 'builder'],
    steadyPlans(settings, names),
    workersFor(settings.agents, settings.options.workers),
  );
  await run.startWaiting();
  await run.startSending();
  const coordinatorConfiguration = await prepareWorkspace(run, folder, workspace);
  const [builder, coordinator] = await runSessions(
    run,
    coordinatorConfiguration,
    workspace,
    folder,
  );
  const messages = await describeExchange(run);
  await run.stopSending();
  const { result } = await run.close();
  result.scenarioFigures.harnesses = {
    versions: {
      'Claude Code': await readCommandOutput(['claude', '--version']),
      OpenCode: await readCommandOutput(['opencode', '--version']),
      'Builder model': builderModel,
    },
    sessions: { coordinator: describeSession(coordinator), builder: describeSession(builder) },
    messages,
  };
  await saveResult(result, settings.options);
  return result;
};
