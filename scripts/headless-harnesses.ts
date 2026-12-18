// Real harness sessions, run headless against a real `ripple serve` (the real run and the skill
// evals). Nothing here simulates a harness.
//
// Isolation (issue #70): a session sees neither the operator's environment nor their personal
// harness setup. Each gets a minimal environment (scripts/harness-environment.ts), so no session
// token, plugin directory or model choice of the shell that starts the run leaks in. Claude Code
// loads project and local settings only (no user plugins, skills or hooks), OpenCode gets a config
// folder of its own and an explicit model, keeping only its stored provider login, and OMP runs from
// an isolated install with its own HOME.
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Subprocess } from 'bun';
import { harnessEnvironment } from './harness-environment';
import type { LiveProcesses } from './live-processes';
import { gitIsolation } from './processes';
import type { SessionEnd } from './skill-grading';
import {
  renderClaudeCodeTranscript,
  renderOmpTranscript,
  renderOpenCodeTranscript,
} from './transcripts';

// Where one session runs: its workspace, the run directory that keeps its raw transcript, and the
// configuration folder it gets instead of the operator's.
export type Place = { workspace: string; runDirectory: string; configuration: string };

export type Launch = Place & { url: string; token: string; agent: string; prompt: string };

// What starting a session takes, as data: the files to write (each holds a token, so only its owner
// reads it), the links to make, the folders to create, and the command.
export type LaunchPlan = {
  files: { path: string; content: string }[];
  links: { path: string; target: string }[];
  folders: string[];
  command: string[];
};

// How a harness is configured for one agent and started on one prompt, and how its transcript is
// curated.
export type HeadlessHarness = {
  name: string;
  versionCommand: string[];
  environment: (place: Place) => Record<string, string>;
  plan: (launch: Launch) => LaunchPlan;
  render: (raw: string, agent: string) => string;
};

export const carryOut = async (plan: LaunchPlan): Promise<string[]> => {
  for (const folder of plan.folders) {
    await mkdir(folder, { recursive: true });
  }
  for (const file of plan.files) {
    await mkdir(dirname(file.path), { recursive: true });
    await writeFile(file.path, file.content, { mode: 0o600 });
  }
  for (const link of plan.links) {
    await mkdir(dirname(link.path), { recursive: true });
    await symlink(link.target, link.path);
  }
  return plan.command;
};

export const mcpConfigurationOf = (url: string, token: string) =>
  JSON.stringify({
    mcpServers: { ripple: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } },
  });

// Only the run's MCP server, and only the project's and local settings: no user plugins, skills or
// hooks. No session is saved under the operator's ~/.claude/projects.
export const claudeCodeCommand = (launch: {
  prompt: string;
  mcpConfiguration: string;
  allowedTools: string[];
}) => [
  'claude',
  '-p',
  launch.prompt,
  '--mcp-config',
  launch.mcpConfiguration,
  '--strict-mcp-config',
  '--setting-sources',
  'project,local',
  '--allowedTools',
  ...launch.allowedTools,
  '--output-format',
  'stream-json',
  '--verbose',
  '--no-session-persistence',
];

export const claudeCode = (allowedTools: string[]): HeadlessHarness => ({
  name: 'Claude Code',
  versionCommand: ['claude', '--version'],
  environment: () => ({}),
  plan: ({ url, token, agent, prompt, runDirectory }) => {
    const mcpConfiguration = join(runDirectory, `${agent}.mcp.json`);
    return {
      files: [{ path: mcpConfiguration, content: mcpConfigurationOf(url, token) }],
      links: [],
      folders: [],
      command: claudeCodeCommand({ prompt, mcpConfiguration, allowedTools }),
    };
  },
  render: renderClaudeCodeTranscript,
});

export const ompBinaryIn = (ompRoot: string) => join(ompRoot, 'node_modules', '.bin', 'omp');

export const ompCommand = (launch: { binary: string; workspace: string; prompt: string }) => [
  launch.binary,
  '-p',
  '--mode',
  'json',
  '--no-session',
  '--cwd',
  launch.workspace,
  launch.prompt,
];

// A long-lived OMP session on stdin and stdout (OMP 19.4.11's RPC mode), for the OMP wake run:
// unlike `-p`, it does not end after one turn, so a pointer its extension sends can start another.
// Every tool is approved: no person answers a dialog on the RPC wire.
export const ompRpcCommand = (launch: { binary: string; workspace: string }) => [
  launch.binary,
  '--mode',
  'rpc',
  '--auto-approve',
  '--cwd',
  launch.workspace,
];

export const omp = (ompRoot: string): HeadlessHarness => {
  const binary = ompBinaryIn(ompRoot);
  return {
    name: 'OMP',
    versionCommand: [binary, '--version'],
    environment: () => ({ HOME: join(ompRoot, 'home') }),
    // OMP reads project MCP servers from .omp/mcp.json, which outranks OpenCode's opencode.json.
    plan: ({ url, token, prompt, workspace }) => ({
      files: [
        { path: join(workspace, '.omp', 'mcp.json'), content: mcpConfigurationOf(url, token) },
      ],
      links: [],
      folders: [],
      command: ompCommand({ binary, workspace, prompt }),
    }),
    render: renderOmpTranscript,
  };
};

export const openCodeCommand = (launch: { binary: string; model: string; prompt: string }) => [
  launch.binary,
  'run',
  '--standalone',
  '--auto',
  '--format',
  'json',
  '--model',
  launch.model,
  launch.prompt,
];

export const openCodeConfigurationOf = (url: string, token: string) =>
  JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    mcp: {
      servers: { ripple: { type: 'remote', url, headers: { Authorization: `Bearer ${token}` } } },
    },
  });

// A session of OpenCode's shared background service, never standalone: `run` creates it, sends the
// prompt and ends when the turn ends, and the session lives on in the service, where later turns
// are started through the service's API (ADR 0037).
export const openCodeSharedRunCommand = (launch: {
  binary: string;
  model: string;
  title: string;
  prompt: string;
}) => [
  launch.binary,
  'run',
  '--auto',
  '--format',
  'json',
  '--model',
  launch.model,
  '--title',
  launch.title,
  launch.prompt,
];

// The run's own HOME and XDG folders, for the shared service and every client of it: the service
// inherits the environment of the client that starts it, so this is the one isolation they share.
export const openCodeSharedEnvironment = (runDirectory: string, installRoot: string) => ({
  ...openCodeIdentity(installRoot),
  XDG_CONFIG_HOME: join(runDirectory, 'config'),
  XDG_STATE_HOME: join(runDirectory, 'state'),
  XDG_CACHE_HOME: join(runDirectory, 'cache'),
});

// The isolated install of OpenCode (<harnesses>/opencode): its binary, and the HOME and data folder
// the operator logged in once, with `openCodeLoginCommand`. Nothing of the operator's OpenCode is
// read or linked, and the install's database keeps any login the provider renews.
export const openCodeBinaryIn = (installRoot: string) => join(installRoot, 'bin', 'opencode');

export const openCodeIdentity = (installRoot: string) => ({
  HOME: join(installRoot, 'home'),
  XDG_DATA_HOME: join(installRoot, 'data'),
  OPENCODE_DISABLE_CLAUDE_CODE: '1',
});

export const openCodeLoginCommand = (installRoot: string) =>
  `env HOME=${join(installRoot, 'home')} XDG_DATA_HOME=${join(installRoot, 'data')} ${openCodeBinaryIn(installRoot)} auth login --standalone`;

// OpenCode reads skills from its home folder (~/.agents/skills, and ~/.claude through its Claude Code
// compatibility, which is also off): every session uses the isolated install's HOME and data folder,
// where the operator's one login lives, so none reads the operator's skills or login. Sessions that
// run together share its database.
export const openCode = ({
  model,
  installRoot,
}: {
  model: string;
  installRoot: string;
}): HeadlessHarness => ({
  name: 'OpenCode',
  versionCommand: [openCodeBinaryIn(installRoot), '--version'],
  environment: () => openCodeIdentity(installRoot),
  plan: ({ url, token, prompt, workspace }) => ({
    files: [
      { path: join(workspace, 'opencode.json'), content: openCodeConfigurationOf(url, token) },
    ],
    links: [],
    folders: [openCodeIdentity(installRoot).HOME, openCodeIdentity(installRoot).XDG_DATA_HOME],
    command: openCodeCommand({ binary: openCodeBinaryIn(installRoot), model, prompt }),
  }),
  render: renderOpenCodeTranscript,
});

// The session's whole environment: the allowlist of scripts/harness-environment.ts, its workspace
// as PWD (OpenCode finds its project from PWD, not the process cwd), a config folder of its own, git
// without the operator's configuration, which, started inside its workspace, never leaves it, and
// what its harness sets itself.
export const sessionEnvironment = (
  parent: Record<string, string | undefined>,
  place: Place,
  environment: Record<string, string>,
) =>
  harnessEnvironment(parent, {
    PWD: place.workspace,
    XDG_CONFIG_HOME: place.configuration,
    GIT_CEILING_DIRECTORIES: dirname(place.workspace),
    ...gitIsolation,
    ...environment,
  });

export type Session = {
  name: string;
  process: Subprocess;
  transcript: string;
  errors: string;
  forget: () => void;
};

// A harness's version is read the way its session runs: in a folder of the run, with the session's
// environment, never the operator's.
export const versionEnvironment = (
  parent: Record<string, string | undefined>,
  harness: HeadlessHarness,
  folder: string,
): Record<string, string> => {
  const place = { workspace: folder, runDirectory: folder, configuration: folder };
  return sessionEnvironment(parent, place, harness.environment(place));
};

type SessionStart = {
  name: string;
  command: string[];
  place: Place;
  environment?: Record<string, string>;
  live: LiveProcesses;
  // A session that takes its prompts on stdin (OMP's RPC mode) keeps it open as a pipe.
  stdin?: 'pipe';
  // Each stdout line written with the time the run read it (stampedLine), so the run can order
  // the session's events against the daemon's own times.
  stamped?: boolean;
};

// A stdout line of a session with the time the run read it, so every time a verdict compares is
// the run's own clock, the clock of the daemon's `sent_at` on the same machine.
export const stampedLine = (at: number, line: string): string =>
  `${JSON.stringify({ at, line })}\n`;

// Writes each line of a stream to the file as a stamped line, as it arrives.
export const stampLines = async (stream: ReadableStream<Uint8Array>, path: string) => {
  const writer = Bun.file(path).writer();
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of stream) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      writer.write(stampedLine(Date.now(), line));
    }
    await writer.flush();
  }
  if (pending !== '') {
    writer.write(stampedLine(Date.now(), pending));
  }
  await writer.end();
};

const signalGroup = (leader: number, signal: NodeJS.Signals) => {
  try {
    process.kill(-leader, signal);
  } catch {
    // ESRCH: every process of the group has already ended.
  }
};

const groupAlive = (leader: number) => {
  try {
    process.kill(-leader, 0);
    return true;
  } catch {
    return false;
  }
};

// The grace a harness gets to end on SIGTERM before it is killed.
export const sessionGraceMilliseconds = 10_000;

// Ends a session's process group: SIGTERM, then SIGKILL for any process still in it after the grace
// period, the harness itself or one it started that ignores SIGTERM.
export const endGroup = async (leader: number, graceMilliseconds: number) => {
  const deadline = Date.now() + graceMilliseconds;
  signalGroup(leader, 'SIGTERM');
  while (groupAlive(leader) && Date.now() < deadline) {
    await Bun.sleep(100);
  }
  if (groupAlive(leader)) {
    signalGroup(leader, 'SIGKILL');
  }
};

// Each session writes its raw transcript into its run directory as it runs. It leads a process group
// of its own, so stopping it also stops the shells and servers it started, and the run's registry
// stops it if the run is interrupted.
export const startSession = (start: SessionStart): Session => {
  const transcript = join(start.place.runDirectory, `${start.name}.jsonl`);
  const errors = join(start.place.runDirectory, `${start.name}.stderr.log`);
  const child = Bun.spawn(start.command, {
    cwd: start.place.workspace,
    env: sessionEnvironment(process.env, start.place, start.environment ?? {}),
    stdin: start.stdin ?? null,
    stdout: start.stamped ? 'pipe' : Bun.file(transcript),
    stderr: Bun.file(errors),
    detached: true,
  });
  if (start.stamped && child.stdout instanceof ReadableStream) {
    void stampLines(child.stdout, transcript);
  }
  const forget = start.live.track(() => endGroup(child.pid, sessionGraceMilliseconds));
  return { name: start.name, process: child, transcript, errors, forget };
};

// Stops whatever is left of a session, running or ended: its whole group, then its harness.
export const stopSession = async (session: Session, graceMilliseconds: number) => {
  await endGroup(session.process.pid, graceMilliseconds);
  await session.process.exited;
  session.forget();
};

type SessionLimits = { timeoutMinutes: number; graceMilliseconds: number };

// A session that outlives its time limit is stopped, and said to have timed out.
export const finishSession = async (
  session: Session,
  limits: SessionLimits,
): Promise<SessionEnd> => {
  const { timeoutMinutes, graceMilliseconds } = limits;
  const timedOut = Promise.withResolvers<'timed out'>();
  const timer = setTimeout(() => timedOut.resolve('timed out'), timeoutMinutes * 60 * 1000);
  const outcome = await Promise.race([session.process.exited, timedOut.promise]);
  clearTimeout(timer);
  if (outcome === 'timed out') {
    console.log(`${session.name}: no end within ${timeoutMinutes} minutes, stopping it`);
    await stopSession(session, graceMilliseconds);
    return { kind: 'timed out' };
  }
  return { kind: 'exited', exitCode: outcome };
};

// The installs and logins of the harnesses live in the main checkout, which a worktree shares: git's
// common directory is the main checkout's .git in both.
export const harnessesDirectory = (
  commonDirectory: string,
  environment: Record<string, string | undefined>,
): string => {
  const chosen = environment.RIPPLE_HARNESSES_DIR;
  return chosen ? resolve(chosen) : join(dirname(commonDirectory), 'dist', 'harnesses');
};

// The skill under test goes where Claude Code (.claude/skills) and the harnesses that read .agents
// (OpenCode, OMP) find it in the workspace.
export const skillInstallCommand = (binary: string, workspace: string): string[] => [
  binary,
  'skill',
  'install',
  '--dir',
  join(workspace, '.claude', 'skills'),
  '--dir',
  join(workspace, '.agents', 'skills'),
];
