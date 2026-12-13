import { describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { FileSink } from 'bun';
import {
  claudeCode,
  claudeCodeCommand,
  harnessesDirectory,
  mcpConfigurationOf,
  omp,
  ompCommand,
  ompRpcCommand,
  openCode,
  openCodeCommand,
  openCodeConfigurationOf,
  openCodeLoginIn,
  openCodeSharedEnvironment,
  openCodeSharedRunCommand,
  sessionEnvironment,
  skillInstallCommand,
  stampLines,
  startSession,
  stopSession,
  versionEnvironment,
} from '../headless-harnesses';
import { LiveProcesses } from '../live-processes';
import { gitIsolation } from '../processes';

describe('The harnesses folder', () => {
  it('is dist/harnesses of the main checkout, found from git common directory', () => {
    const commonDirectory = '/work/ripple/.git';

    const directory = harnessesDirectory(commonDirectory, {});

    expect(directory).toBe('/work/ripple/dist/harnesses');
  });
  it('ignores an empty RIPPLE_HARNESSES_DIR', () => {
    const environment = { RIPPLE_HARNESSES_DIR: '' };

    const directory = harnessesDirectory('/work/ripple/.git', environment);

    expect(directory).toBe('/work/ripple/dist/harnesses');
  });
  it('resolves a relative RIPPLE_HARNESSES_DIR, which a session in its workspace could not read', () => {
    const environment = { RIPPLE_HARNESSES_DIR: 'dist/harnesses' };

    const directory = harnessesDirectory('/work/ripple/.git', environment);

    expect(directory).toBe(resolve('dist/harnesses'));
  });
  it('is RIPPLE_HARNESSES_DIR when it is set', () => {
    const environment = { RIPPLE_HARNESSES_DIR: '/opt/harnesses' };

    const directory = harnessesDirectory('/work/ripple/.git', environment);

    expect(directory).toBe('/opt/harnesses');
  });
});

describe('The command of a harness', () => {
  it("runs Claude Code with only the run's MCP server and the project's settings, saving no session", () => {
    const command = claudeCodeCommand({
      prompt: 'Handle your inbox.',
      mcpConfiguration: '/run/builder.mcp.json',
      allowedTools: ['mcp__ripple', 'Skill'],
    });

    expect(command).toEqual([
      'claude',
      '-p',
      'Handle your inbox.',
      '--mcp-config',
      '/run/builder.mcp.json',
      '--strict-mcp-config',
      '--setting-sources',
      'project,local',
      '--allowedTools',
      'mcp__ripple',
      'Skill',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
    ]);
  });
  it('runs OMP in the workspace, without a stored session', () => {
    const command = ompCommand({ binary: '/h/omp/omp', workspace: '/run/ws', prompt: 'Go.' });

    expect(command).toEqual([
      '/h/omp/omp',
      '-p',
      '--mode',
      'json',
      '--no-session',
      '--cwd',
      '/run/ws',
      'Go.',
    ]);
  });
  it('writes each stdout line stamped, across chunks, the last one without a newline too', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ripple-stamped-'));
    const path = join(folder, 'session.jsonl');
    const chunks = ['{"type":"a"}\n{"ty', 'pe":"b"}\n', 'tail'].map((text) =>
      new TextEncoder().encode(text),
    );
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });

    await stampLines(stream, path);

    const written = (await readFile(path, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    await rm(folder, { recursive: true, force: true });
    expect(written.map((entry) => entry.line)).toEqual(['{"type":"a"}', '{"type":"b"}', 'tail']);
    expect(written.every((entry) => typeof entry.at === 'number')).toBe(true);
  });
  it('keeps a piped stdin open and stamps each stdout line of a session', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ripple-session-'));
    const live = new LiveProcesses();
    const session = startSession({
      name: 'echo',
      command: ['sh', '-c', 'while read line; do echo "got $line"; done'],
      place: { workspace: folder, runDirectory: folder, configuration: folder },
      live,
      stdin: 'pipe',
      stamped: true,
    });
    const stdin = session.process.stdin as FileSink;

    stdin.write('one\ntwo\n');
    await stdin.flush();
    const lines = async () =>
      (await readFile(session.transcript, 'utf8').catch(() => ''))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line).line);
    for (let attempt = 0; attempt < 200 && (await lines()).length < 2; attempt++) {
      await Bun.sleep(10);
    }
    const written = await lines();
    await stopSession(session, 1_000);
    await rm(folder, { recursive: true, force: true });

    expect(written).toEqual(['got one', 'got two']);
  });

  it('runs a long-lived OMP session on its RPC wire, in the workspace', () => {
    const command = ompRpcCommand({ binary: '/h/omp/omp', workspace: '/run/ws' });

    expect(command).toEqual(['/h/omp/omp', '--mode', 'rpc', '--auto-approve', '--cwd', '/run/ws']);
  });
  it('runs OpenCode standalone, with the model it is given', () => {
    const command = openCodeCommand({ model: 'github-copilot/claude-sonnet-5.5', prompt: 'Go.' });

    expect(command).toEqual([
      'opencode',
      'run',
      '--standalone',
      '--auto',
      '--format',
      'json',
      '--model',
      'github-copilot/claude-sonnet-5.5',
      'Go.',
    ]);
  });
});

describe('The environment of a session', () => {
  const parent = { PATH: '/usr/bin', HOME: '/home/ada', OPENCODE_CONFIG: '/home/ada/oc.json' };
  const place = { workspace: '/run/ws', runDirectory: '/run', configuration: '/run/config' };

  it("runs in its workspace, with a config folder of its own, no git config of the operator's, and nothing else of the parent", () => {
    const environment = sessionEnvironment(parent, place, {});

    expect(environment).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/ada',
      PWD: '/run/ws',
      XDG_CONFIG_HOME: '/run/config',
      GIT_CEILING_DIRECTORIES: '/run',
      ...gitIsolation,
    });
  });
  it('gives OMP a HOME of its own', () => {
    const environment = sessionEnvironment(parent, place, omp('/h/omp').environment(place));

    expect(environment.HOME).toBe('/h/omp/home');
  });
  it("turns off OpenCode's Claude Code compatibility, which reads the operator's skills", () => {
    const environment = sessionEnvironment(
      parent,
      place,
      openCode({ model: 'm', login: '/home/ada/auth.json' }).environment(place),
    );

    expect(environment.OPENCODE_DISABLE_CLAUDE_CODE).toBe('1');
  });
});

describe('The launch plan of a harness', () => {
  const launch = {
    workspace: '/run/ws',
    runDirectory: '/run',
    configuration: '/run/config',
    url: 'http://127.0.0.1:7475/mcp',
    token: 'rpl_token',
    agent: 'builder',
    prompt: 'Go.',
  };

  it("gives the MCP server the agent's bearer", () => {
    const configuration = JSON.parse(mcpConfigurationOf(launch.url, launch.token));

    expect(configuration).toEqual({
      mcpServers: {
        ripple: { type: 'http', url: launch.url, headers: { Authorization: 'Bearer rpl_token' } },
      },
    });
  });
  it("gives OpenCode's MCP server the agent's bearer", () => {
    const configuration = JSON.parse(openCodeConfigurationOf(launch.url, launch.token));

    expect(configuration.mcp.servers.ripple).toEqual({
      type: 'remote',
      url: launch.url,
      headers: { Authorization: 'Bearer rpl_token' },
    });
  });
  it("writes Claude Code's MCP configuration in the run's folder and allows the tools given", () => {
    const plan = claudeCode(['mcp__ripple', 'Read']).plan(launch);

    expect({ files: plan.files, allowed: plan.command.slice(9, 11) }).toEqual({
      files: [
        { path: '/run/builder.mcp.json', content: mcpConfigurationOf(launch.url, launch.token) },
      ],
      allowed: ['mcp__ripple', 'Read'],
    });
  });
  it("writes OMP's MCP configuration in the workspace", () => {
    const plan = omp('/h/omp').plan(launch);

    expect(plan.files).toEqual([
      { path: '/run/ws/.omp/mcp.json', content: mcpConfigurationOf(launch.url, launch.token) },
    ]);
  });
  it("writes OpenCode's configuration in the workspace and runs the model given", () => {
    const plan = openCode({
      model: 'github-copilot/claude-sonnet-5.5',
      login: '/home/ada/auth.json',
    }).plan(launch);

    expect({ files: plan.files, model: plan.command.at(-2) }).toEqual({
      files: [
        {
          path: '/run/ws/opencode.json',
          content: openCodeConfigurationOf(launch.url, launch.token),
        },
      ],
      model: 'github-copilot/claude-sonnet-5.5',
    });
  });
});

describe("OpenCode's own places", () => {
  const place = { workspace: '/run/ws', runDirectory: '/run', configuration: '/run/config' };
  const harness = openCode({ model: 'm', login: '/home/ada/.local/share/opencode/auth.json' });

  it('starts a session on the shared service, never standalone, with the model it is given', () => {
    const command = openCodeSharedRunCommand({
      binary: '/harnesses/opencode/bin/opencode',
      model: 'github-copilot/claude-sonnet-5.5',
      title: 'builder',
      prompt: 'Go.',
    });

    expect(command).toEqual([
      '/harnesses/opencode/bin/opencode',
      'run',
      '--auto',
      '--format',
      'json',
      '--model',
      'github-copilot/claude-sonnet-5.5',
      '--title',
      'builder',
      'Go.',
    ]);
  });
  it("gives the shared service and its clients the run's HOME and every XDG folder", () => {
    expect(openCodeSharedEnvironment('/run')).toEqual({
      HOME: '/run/home',
      XDG_CONFIG_HOME: '/run/config',
      XDG_DATA_HOME: '/run/data',
      XDG_STATE_HOME: '/run/state',
      XDG_CACHE_HOME: '/run/cache',
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
    });
  });
  it("finds the operator's login in their data folder", () => {
    const logins = [
      openCodeLoginIn('/home/ada', {}),
      openCodeLoginIn('/home/ada', { XDG_DATA_HOME: '/data/ada' }),
    ];

    expect(logins).toEqual([
      '/home/ada/.local/share/opencode/auth.json',
      '/data/ada/opencode/auth.json',
    ]);
  });
  it("gives a session a HOME of its own, so it reads none of the operator's skills", () => {
    const environment = harness.environment(place);

    expect(environment).toEqual({
      HOME: '/run/opencode-home',
      XDG_DATA_HOME: '/run/opencode-data',
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
    });
  });
  it("keeps only the operator's login in the session's data folder", () => {
    const plan = harness.plan({ ...place, url: 'u', token: 't', agent: 'builder', prompt: 'Go.' });

    expect({ links: plan.links, folders: plan.folders }).toEqual({
      links: [
        {
          path: '/run/opencode-data/opencode/auth.json',
          target: '/home/ada/.local/share/opencode/auth.json',
        },
      ],
      folders: ['/run/opencode-home'],
    });
  });
});

describe('The skill of a workspace', () => {
  it('is installed where Claude Code and the harnesses that read .agents find it', () => {
    const command = skillInstallCommand('/repo/dist/ripple', '/run/ws');

    expect(command).toEqual([
      '/repo/dist/ripple',
      'skill',
      'install',
      '--dir',
      '/run/ws/.claude/skills',
      '--dir',
      '/run/ws/.agents/skills',
    ]);
  });
});

describe('The environment a version is read in', () => {
  it("is a session's, in a folder of the run, with the harness's own settings", () => {
    const parent = { PATH: '/usr/bin', HOME: '/home/ada' };

    const environment = versionEnvironment(parent, omp('/h/omp'), '/run/version');

    expect(environment).toEqual({
      PATH: '/usr/bin',
      HOME: '/h/omp/home',
      PWD: '/run/version',
      XDG_CONFIG_HOME: '/run/version',
      GIT_CEILING_DIRECTORIES: '/run',
      ...gitIsolation,
    });
  });
});

describe('The whole launch plan of each harness', () => {
  const launch = {
    workspace: '/run/ws',
    runDirectory: '/run',
    configuration: '/run/config',
    url: 'http://127.0.0.1:7475/mcp',
    token: 'rpl_token',
    agent: 'builder',
    prompt: 'Go.',
  };
  const mcp = mcpConfigurationOf(launch.url, launch.token);

  it('runs Claude Code on the configuration it writes, with the prompt', () => {
    const plan = claudeCode(['mcp__ripple']).plan(launch);

    expect(plan).toEqual({
      files: [{ path: '/run/builder.mcp.json', content: mcp }],
      links: [],
      folders: [],
      command: claudeCodeCommand({
        prompt: 'Go.',
        mcpConfiguration: '/run/builder.mcp.json',
        allowedTools: ['mcp__ripple'],
      }),
    });
  });
  it("runs OMP's own binary in the workspace, with the prompt", () => {
    const harness = omp('/h/omp');

    const plan = harness.plan(launch);

    expect({ plan, version: harness.versionCommand }).toEqual({
      plan: {
        files: [{ path: '/run/ws/.omp/mcp.json', content: mcp }],
        links: [],
        folders: [],
        command: [
          '/h/omp/node_modules/.bin/omp',
          '-p',
          '--mode',
          'json',
          '--no-session',
          '--cwd',
          '/run/ws',
          'Go.',
        ],
      },
      version: ['/h/omp/node_modules/.bin/omp', '--version'],
    });
  });
  it('runs OpenCode with its configuration, its own home and its login, with the prompt', () => {
    const plan = openCode({ model: 'm', login: '/home/ada/auth.json' }).plan(launch);

    expect(plan).toEqual({
      files: [
        {
          path: '/run/ws/opencode.json',
          content: openCodeConfigurationOf(launch.url, launch.token),
        },
      ],
      links: [{ path: '/run/opencode-data/opencode/auth.json', target: '/home/ada/auth.json' }],
      folders: ['/run/opencode-home'],
      command: [
        'opencode',
        'run',
        '--standalone',
        '--auto',
        '--format',
        'json',
        '--model',
        'm',
        'Go.',
      ],
    });
  });
});
