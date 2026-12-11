// The Herdr real run's machinery (issue #125): an isolated Herdr server, a thin client over the
// `herdr` CLI, and the pointers Ripple typed into each pane. Never run bare `herdr`: it attaches a TUI.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { harnessEnvironment } from './harness-environment';
import { endGroup } from './headless-harnesses';
import type { LiveProcesses } from './live-processes';
import { run, runOrThrow } from './processes';

export type Pointer = { agent: string; line: string };

const pointerPattern =
  /<ripple>\d+ new messages? for ([a-z][a-z0-9_-]*)\. Call the ripple wait tool\.<\/ripple>/g;

// Box-drawing characters (U+2500 to U+257F) that a TUI draws around a prompt.
const boxBorders = /[─-╿]/g;

// One line of text: borders stripped, word-wrapped lines joined, whitespace normalized.
const unwrap = (pane: string): string =>
  pane
    .split('\n')
    .map((line) => line.replaceAll(boxBorders, ' '))
    .join(' ')
    .replaceAll(/\s+/g, ' ');

// The pointer lines Ripple typed into a pane (ADR 0022), in the order they appear.
export const pointersIn = (pane: string): Pointer[] =>
  [...unwrap(pane).matchAll(pointerPattern)].map((match) => ({
    agent: match[1] ?? '',
    line: match[0],
  }));

// The pointers in a pane read through several views of its scrollback: the largest set any one view
// shows, since every view repeats the same pointers.
export const pointersInViews = (views: string[]): Pointer[] =>
  views
    .map(pointersIn)
    .reduce<Pointer[]>((largest, found) => (found.length > largest.length ? found : largest), []);

// Whether OpenCode's footer shows its MCP servers connected. OpenCode 2.4 counts them in its footer
// (`⊙ 1 MCP`, then its version), and appends a status when one fails (`⊙ 1 MCP failed /mcps`).
const connectedFooter = /^⊙ [1-9]\d* MCPs?(\s+\d+(\.\d+)+)?$/;

export const openCodeShowsConnectedMcp = (pane: string): boolean =>
  pane.split('\n').some((line) => connectedFooter.test(line.trim()));

export type AgentStatus = 'idle' | 'working' | 'blocked' | 'done' | 'unknown';

// Without SHELL, a Herdr pane's shell loads no personal profile.
export const withoutShell = (environment: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(environment).filter(([name]) => name !== 'SHELL'));

// OMP runs one daemon per OMP_DAEMON_DIR, by default under its HOME, which every OMP run of the
// shared install uses. The run's coordinator gets a folder of its own, inside the run's short Herdr
// HOME (a Unix socket path is limited to about 104 bytes on macOS), so the daemon it starts is the
// run's, and the run's last sweep may stop it.
export const ompDaemonFolderIn = (herdrHome: string): string => join(herdrHome, 'omp');

// Herdr's replies, read from its CLI's stdout exactly as it prints them: one JSON object, whose
// result holds what each command reports. Only the fields the run needs are read, and a reply that
// lacks one is refused; other keys are left alone, so a Herdr release that adds a field still runs.
const resultOf = (stdout: string): Record<string, unknown> =>
  (JSON.parse(stdout) as { result?: Record<string, unknown> }).result ?? {};

// The process groups a pane runs, from `herdr pane process-info`: its shell's, and the foreground
// one, which is the agent's once it has started.
export const paneProcessGroupsOf = (stdout: string): number[] => {
  const pane = resultOf(stdout).process_info as
    | { shell_pid?: unknown; foreground_process_group_id?: unknown }
    | undefined;
  const groups = [pane?.shell_pid, pane?.foreground_process_group_id];
  // A group of 0 or 1, or a negative one, would turn a signal on the operator's own processes.
  if (!groups.every((group) => Number.isInteger(group) && (group as number) > 1)) {
    throw new Error(`Herdr reported no process of its own for the pane: ${stdout}`);
  }
  return groups as number[];
};

// The pane a reply names: `root_pane` when it created a workspace, `pane` when it split one.
// Each pane's agent status, from `herdr agent list`.
export const agentStatusesOf = (stdout: string): Record<string, AgentStatus> => {
  const statuses: unknown[] = ['idle', 'working', 'blocked', 'done', 'unknown'];
  const agents = resultOf(stdout).agents;
  if (!Array.isArray(agents)) {
    throw new Error(`Herdr listed no agents field: ${stdout}`);
  }
  return Object.fromEntries(
    agents.map((agent: { pane_id?: unknown; agent_status?: unknown }) => {
      if (typeof agent.pane_id !== 'string' || !statuses.includes(agent.agent_status)) {
        throw new Error(`Herdr listed an agent without a known status and pane: ${stdout}`);
      }
      return [agent.pane_id, agent.agent_status as AgentStatus];
    }),
  );
};

export const paneIdOf = (stdout: string, field: 'root_pane' | 'pane'): string => {
  const pane = resultOf(stdout)[field] as { pane_id?: unknown } | undefined;
  if (typeof pane?.pane_id !== 'string') {
    throw new Error(`Herdr named no pane in its reply: ${stdout}`);
  }
  return pane.pane_id;
};

type ServerStart = {
  binary: string;
  live: LiveProcesses;
  socketTimeoutMilliseconds?: number;
  graceMilliseconds?: number;
};

// A headless Herdr server with a HOME of its own, made for one run under the temporary folder: a
// Unix socket path is limited to about 104 bytes on macOS, and a fresh HOME never meets a server
// left over from another run. It leads a process group of its own, so the terminal's Ctrl-C reaches
// only the run, which stops it through its LiveProcesses.
export class HerdrServer {
  // The process groups of the panes' shells and agents, recorded as each agent starts: a server
  // that dies mid-run could no longer name them.
  private readonly groups = new Set<number>();
  private sentPrompts = 0;
  private stopping: Promise<void> | undefined;

  private constructor(
    private readonly binary: string,
    readonly home: string,
    private readonly environment: Record<string, string>,
    private readonly leader: number,
    private readonly graceMilliseconds: number,
  ) {}

  static async start(start: ServerStart): Promise<HerdrServer> {
    const { binary, live } = start;
    const socketTimeoutMilliseconds = start.socketTimeoutMilliseconds ?? 15_000;
    const home = await mkdtemp(join(tmpdir(), 'ripple-herdr-'));
    const environment = withoutShell(
      harnessEnvironment(process.env, {
        HOME: home,
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        TERM: 'xterm-256color',
        LANG: process.env.LANG ?? 'en_US.UTF-8',
      }),
    );
    const spawned = await Promise.resolve()
      .then(() =>
        Bun.spawn([binary, 'server'], {
          detached: true,
          cwd: home,
          env: environment,
          stdout: 'ignore',
          stderr: 'pipe',
        }),
      )
      .catch(async (error: unknown) => {
        await rm(home, { recursive: true, force: true });
        throw error;
      });
    const server = new HerdrServer(
      binary,
      home,
      environment,
      spawned.pid,
      start.graceMilliseconds ?? 5_000,
    );
    live.track(() => server.stop());
    const errors = textOf(spawned.stderr);
    const deadline = Date.now() + socketTimeoutMilliseconds;
    while (live.isStopping() || !(await server.listening())) {
      if (live.isStopping()) {
        throw new Error('the run stopped while the Herdr server was starting');
      }
      if (spawned.exitCode !== null || Date.now() > deadline) {
        throw new Error(
          `the Herdr server did not open its socket within ${socketTimeoutMilliseconds / 1000} s (exit ${spawned.exitCode ?? 'none yet'}): ${errors()}`,
        );
      }
      await Bun.sleep(200);
    }
    return server;
  }

  socketPath(): string {
    return join(this.home, '.config', 'herdr', 'herdr.sock');
  }

  async version(): Promise<string> {
    return (await this.text(['--version'])).trim();
  }

  async createWorkspace(cwd: string, environment: Record<string, string>): Promise<string> {
    const reply = await this.text([
      'workspace',
      'create',
      '--cwd',
      cwd,
      '--label',
      'ripple-run',
      ...envFlags(environment),
    ]);
    return paneIdOf(reply, 'root_pane');
  }

  async splitRight(
    pane: string,
    cwd: string,
    environment: Record<string, string>,
  ): Promise<string> {
    const reply = await this.text([
      'pane',
      'split',
      pane,
      '--direction',
      'right',
      '--cwd',
      cwd,
      ...envFlags(environment),
      '--no-focus',
    ]);
    return paneIdOf(reply, 'pane');
  }

  async startAgent(agent: { name: string; kind: string; pane: string; args: string[] }) {
    await this.text(
      [
        'agent',
        'start',
        agent.name,
        '--kind',
        agent.kind,
        '--pane',
        agent.pane,
        '--timeout',
        '90000',
        '--',
        ...agent.args,
      ],
      120_000,
    );
    const processes = await this.text(['pane', 'process-info', '--pane', agent.pane]);
    for (const group of paneProcessGroupsOf(processes)) {
      this.groups.add(group);
    }
  }

  // The script's one way to prompt an agent, and the one call site of `herdr agent prompt`: the
  // count it keeps is the number the evidence states.
  async prompt(pane: string, text: string): Promise<void> {
    this.sentPrompts += 1;
    await this.text(['agent', 'prompt', pane, text]);
  }

  promptsSent(): number {
    return this.sentPrompts;
  }

  async statuses(): Promise<Record<string, AgentStatus>> {
    return agentStatusesOf(await this.text(['agent', 'list']));
  }

  // A pane's text from both of Herdr's scrollback views: OMP's pointer is whole in the unwrapped
  // view, OpenCode's wraps inside a box and is whole only once its lines are joined.
  async read(pane: string): Promise<string[]> {
    const lines = '400';
    return Promise.all([
      this.text(['pane', 'read', pane, '--source', 'recent-unwrapped', '--lines', lines]),
      this.text(['pane', 'read', pane, '--source', 'recent', '--lines', lines]),
    ]);
  }

  // One stop for every caller: the run's end and an interruption wait on the same one. It asks the
  // server to stop, ends its group and each pane's, then removes the temporary HOME.
  stop(): Promise<void> {
    this.stopping ??= this.stopEach();
    return this.stopping;
  }

  // `herdr server stop` gets the grace and no more, raced as well as killed: a child of it could
  // hold its output open. A server that hangs is ended all the same.
  private async stopEach(): Promise<void> {
    await Promise.race([
      run([this.binary, 'server', 'stop'], {
        environment: this.environment,
        cwd: this.home,
        timeoutMilliseconds: this.graceMilliseconds,
      }),
      Bun.sleep(this.graceMilliseconds),
    ]);
    await endGroup(this.leader, this.graceMilliseconds);
    await Promise.all([...this.groups].map((group) => endGroup(group, this.graceMilliseconds)));
    await rm(this.home, { recursive: true, force: true });
  }

  private async listening(): Promise<boolean> {
    const listed = await run([this.binary, 'workspace', 'list'], {
      environment: this.environment,
      cwd: this.home,
      timeoutMilliseconds: 5_000,
    });
    return listed.exitCode === 0;
  }

  // Every Herdr call has a time limit, so a server that stopped answering cannot hang the run.
  private async text(args: string[], timeoutMilliseconds = 30_000): Promise<string> {
    const result = await run([this.binary, ...args], {
      environment: this.environment,
      cwd: this.home,
      timeoutMilliseconds,
    });
    if (result.exitCode !== 0) {
      throw new Error(
        `herdr ${args[0]} ${args[1] ?? ''} exited ${result.exitCode}: ${result.stderr}${result.stdout}`,
      );
    }
    return result.stdout;
  }
}

// Everything a stream has printed so far, read as it arrives so the stream never fills.
const textOf = (stream: ReadableStream<Uint8Array>) => {
  const decoder = new TextDecoder();
  let text = '';
  void (async () => {
    for await (const chunk of stream) {
      text += decoder.decode(chunk, { stream: true });
    }
  })();
  return () => text;
};

// What a pane's process groups no longer hold still belongs to the run: a daemon an agent detached
// into a group of its own, such as OpenCode's opencode-pty or the coordinator's OMP daemon, which
// runs from the run's own OMP_DAEMON_DIR (ompDaemonFolderIn). Each started either from the run's
// folder, or inside a pane, whose environment points XDG_CONFIG_HOME at the run's config folder.
// Read from `ps -axEww -o pid=,command=`, each command line followed by its environment (-E prints
// it; on macOS, -e means every process). A viewer of a file in the folder, or a shell opened there,
// is spared: it neither starts there nor holds the run's XDG_CONFIG_HOME.
export const sweptProcessesOf = (listing: string, folder: string): number[] =>
  listing.split('\n').flatMap((line) => {
    const [, pid, command] = /^\s*(\d+) (.*)$/.exec(line) ?? [];
    const belongs =
      command !== undefined &&
      (command.startsWith(`${folder}/`) || command.includes(` XDG_CONFIG_HOME=${folder}/`));
    return belongs && Number(pid) > 1 ? [Number(pid)] : [];
  });

// shortcut: macOS only, where `ps -E` prints each process's environment; procps on Linux has no -E
// and fails, so the run stops there loudly. A Linux run needs /proc/<pid>/environ instead.
export const stopProcessesUnder = async (folders: string[]): Promise<void> => {
  const listing = (await runOrThrow(['ps', '-axEww', '-o', 'pid=,command='])).stdout;
  for (const pid of folders.flatMap((folder) => sweptProcessesOf(listing, folder))) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ESRCH: it ended between the listing and the signal.
    }
  }
};

const envFlags = (environment: Record<string, string>): string[] =>
  Object.entries(environment).flatMap(([name, value]) => ['--env', `${name}=${value}`]);
