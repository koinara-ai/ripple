import { describe, expect, it } from 'bun:test';
import { parseConfiguration } from '@/configuration/infrastructure/file/parseConfiguration';
import { claudeCode, omp, openCode } from '../headless-harnesses';
import {
  builderConfigurationPath,
  composeRippleToml,
  coordinatorChoiceOf,
  coordinatorConfigurationPath,
  findToken,
  withoutAppliedConfiguration,
} from '../real-run-setup';

const layout = { runDirectory: '/runs/r1', workspace: '/runs/r1/workspace' };

const parsedAgents = (text: string) => {
  const parsed = parseConfiguration(text, { directory: '/runs/r1', homeDirectory: '/home/ada' });
  if (parsed.kind !== 'valid') {
    throw new Error(JSON.stringify(parsed.errors));
  }
  return parsed.configuration;
};

describe('The ripple.toml of a real run', () => {
  it('declares a Claude Code coordinator, an OpenCode builder and the workspace skill folders', () => {
    const text = composeRippleToml({ ...layout, coordinator: 'claude-code' });

    const configuration = parsedAgents(text);

    expect(configuration.agents).toEqual([
      {
        name: 'coordinator',
        harness: 'claude-code',
        harnessConfiguration: '/runs/r1/coordinator.mcp.json',
      },
      {
        name: 'builder',
        harness: 'opencode',
        harnessConfiguration: '/runs/r1/workspace/opencode.json',
      },
    ]);
    expect(configuration.skillFolders).toEqual([
      '/runs/r1/workspace/.claude/skills',
      '/runs/r1/workspace/.agents/skills',
    ]);
  });

  it("declares an OMP coordinator on the workspace's .omp/mcp.json", () => {
    const text = composeRippleToml({ ...layout, coordinator: 'omp' });

    const configuration = parsedAgents(text);

    expect(configuration.agents[0]).toEqual({
      name: 'coordinator',
      harness: 'omp',
      harnessConfiguration: '/runs/r1/workspace/.omp/mcp.json',
    });
  });

  it('declares no daemon settings, so the run passes the daemon it started', () => {
    const configuration = parsedAgents(
      composeRippleToml({ ...layout, coordinator: 'claude-code' }),
    );

    expect([
      configuration.daemon.port.isNone(),
      configuration.daemon.dataDirectory.isNone(),
    ]).toEqual([true, true]);
  });

  it('writes a path holding quotes, a backslash or a control character so it reads back as itself', () => {
    const odd = '/runs/a "b"\\c \'d\'\u007fe';
    const layoutOfOdd = { runDirectory: odd, workspace: `${odd}/workspace` };

    const configuration = parsedAgents(
      composeRippleToml({ ...layoutOfOdd, coordinator: 'claude-code' }),
    );

    expect(configuration.agents[0]?.harnessConfiguration).toBe(`${odd}/coordinator.mcp.json`);
  });
});

describe('Where the coordinator of a real run is configured', () => {
  it('is a file in the run directory for Claude Code, and the workspace .omp/mcp.json for OMP', () => {
    const paths = [
      coordinatorConfigurationPath(layout, 'claude-code'),
      coordinatorConfigurationPath(layout, 'omp'),
    ];

    expect(paths).toEqual(['/runs/r1/coordinator.mcp.json', '/runs/r1/workspace/.omp/mcp.json']);
  });
});

describe('Where the builder of a real run is configured', () => {
  it("is the workspace's opencode.json", () => {
    const path = builderConfigurationPath(layout);

    expect(path).toBe('/runs/r1/workspace/opencode.json');
  });
});

describe('The token in a harness configuration', () => {
  it("reads it from Claude Code's and OMP's mcpServers, and from OpenCode's mcp.servers", () => {
    const bearer = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

    const tokens = [
      findToken({ mcpServers: { ripple: bearer('rpl_a') } }, 'claude-code'),
      findToken({ mcpServers: { ripple: bearer('rpl_b') } }, 'omp'),
      findToken({ mcp: { servers: { ripple: bearer('rpl_c') } } }, 'opencode'),
    ];

    expect(tokens).toEqual(['rpl_a', 'rpl_b', 'rpl_c']);
  });

  it('refuses an Authorization header that is not a bearer token', () => {
    const readings = ['Bearer ', 'Basic abc', 'Bearer rpl_a extra'].map(
      (header) => () =>
        findToken(
          { mcpServers: { ripple: { headers: { Authorization: header } } } },
          'claude-code',
        ),
    );

    for (const reading of readings) {
      expect(reading).toThrow('The claude-code configuration holds no ripple token.');
    }
  });

  it('refuses a configuration that holds no ripple token, naming the harness', () => {
    const reading = () => findToken({ mcpServers: {} }, 'claude-code');

    expect(reading).toThrow('The claude-code configuration holds no ripple token.');
  });
});

describe("A real run's coordinator choice", () => {
  it('is claude-code by default, or the harness the variable names', () => {
    const choices = [undefined, 'claude-code', 'omp'].map(coordinatorChoiceOf);

    expect(choices).toEqual(['claude-code', 'claude-code', 'omp']);
  });

  it('refuses any other harness, naming the two it takes', () => {
    const choosing = () => coordinatorChoiceOf('opencode');

    expect(choosing).toThrow(
      'RIPPLE_REAL_RUN_COORDINATOR must be claude-code or omp, not "opencode"',
    );
  });

  it('refuses an empty or differently cased coordinator choice', () => {
    const choosing = ['', 'OMP'].map((value) => () => coordinatorChoiceOf(value));

    for (const choice of choosing) {
      expect(choice).toThrow('RIPPLE_REAL_RUN_COORDINATOR must be claude-code or omp');
    }
  });
});

describe('A harness plan carried out after ripple apply', () => {
  const plan = {
    files: [{ path: '/runs/r1/workspace/opencode.json', content: '{}' }],
    links: [{ path: '/runs/r1/opencode-data/opencode/auth.json', target: '/home/ada/auth.json' }],
    folders: ['/runs/r1/opencode-home'],
    command: ['opencode', 'run'],
  };

  it('writes no configuration over the one apply wrote, keeping its links, folders and command', () => {
    const carried = withoutAppliedConfiguration(plan, ['/runs/r1/workspace/opencode.json']);

    expect(carried).toEqual({ ...plan, files: [] });
  });

  it('refuses a plan that writes a file apply did not write', () => {
    const carrying = () => withoutAppliedConfiguration(plan, ['/runs/r1/coordinator.mcp.json']);

    expect(carrying).toThrow(
      'The harness plan writes /runs/r1/workspace/opencode.json, which ripple apply did not write.',
    );
  });

  it("writes each harness's configuration where the run's ripple.toml declares it", () => {
    const launch = {
      workspace: layout.workspace,
      runDirectory: layout.runDirectory,
      configuration: '/runs/r1/harness-config',
      url: 'http://127.0.0.1:1/mcp',
      token: 'rpl_a',
      prompt: 'Go.',
    };

    const written = [
      claudeCode([])
        .plan({ ...launch, agent: 'coordinator' })
        .files.map(({ path }) => path),
      omp('/opt/omp')
        .plan({ ...launch, agent: 'coordinator' })
        .files.map(({ path }) => path),
      openCode({ model: 'm', login: '/home/ada/auth.json' })
        .plan({ ...launch, agent: 'builder' })
        .files.map(({ path }) => path),
    ];

    expect(written).toEqual([
      [coordinatorConfigurationPath(layout, 'claude-code')],
      [coordinatorConfigurationPath(layout, 'omp')],
      [builderConfigurationPath(layout)],
    ]);
  });
});
