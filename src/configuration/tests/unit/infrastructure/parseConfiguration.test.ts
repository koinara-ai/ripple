import { describe, expect, it } from 'bun:test';
import {
  type ParsedConfiguration,
  parseConfiguration,
} from '@/configuration/infrastructure/file/parseConfiguration';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Maybe } from '@/shared/domain/Maybe';

const location = {
  directory: '/work/team',
  homeDirectory: '/home/ada',
  userSkillFolders: ['/home/ada/.agents/skills', '/home/ada/.claude/skills'],
};

const lines = (...text: string[]) => `${text.join('\n')}\n`;

describe('Parsing a configuration file', () => {
  it('declares nothing in a file with only its version', () => {
    const source = lines('version = 1');

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'valid',
      configuration: {
        daemon: { port: Maybe.none(), dataDirectory: Maybe.none(), wake: [] },
        agents: [],
        skillFolders: [],
      },
    });
  });

  it("gives a TOML syntax error's line and the parser's message", () => {
    const source = lines('version = 1', 'version = 2');

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [{ line: 2, message: 'Defining a key multiple times is invalid.' }],
    });
  });

  it('gives the line of the key that breaks the schema', () => {
    const source = lines('version = 1', '', '[daemon]', 'port = "7475"');

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [{ line: 4, message: 'daemon.port must be an integer.' }],
    });
  });

  it("gives a missing key the line of its table, or line 1 at the file's top", () => {
    const source = lines(
      '# The team',
      '[[agent]]',
      'name = "coordinator"',
      'harness = "claude-code"',
      'mcp_config = "coordinator.mcp.json"',
      '',
      '[[agent]]',
      'name = "builder-1"',
      'mcp_config = "app/opencode.json"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 1, message: 'Missing key version.' },
        { line: 7, message: 'Missing key agent[1].harness.' },
      ],
    });
  });

  it("resolves an agent's harness configuration against the file's folder", () => {
    const source = lines(
      'version = 1',
      '[[agent]]',
      'name = "builder-1"',
      'harness = "opencode"',
      'mcp_config = "../app/opencode.json"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toMatchObject({
      kind: 'valid',
      configuration: {
        agents: [
          {
            name: 'builder-1',
            harness: 'opencode',
            harnessConfiguration: '/work/app/opencode.json',
          },
        ],
      },
    });
  });

  it('refuses a harness configuration that names a folder, as apply does', () => {
    const sources = ['app/', 'app/.', 'app/..', '.', '~/', '~/.'].map((mcpConfig) =>
      lines(
        'version = 1',
        '[[agent]]',
        'name = "builder-1"',
        'harness = "opencode"',
        `mcp_config = "${mcpConfig}"`,
      ),
    );

    const parsed = sources.map((source) => parseConfiguration(source, location));

    const refused: ParsedConfiguration = {
      kind: 'invalid',
      errors: [{ line: 5, message: 'agent[0].mcp_config names a folder: declare a file in it.' }],
    };
    expect(parsed).toEqual(sources.map(() => refused));
  });

  it('reads any run of separators after ~/ as the home directory', () => {
    const sources = ['~//x.json', '~///x.json'].map((mcpConfig) =>
      lines(
        'version = 1',
        '[[agent]]',
        'name = "builder-1"',
        'harness = "opencode"',
        `mcp_config = "${mcpConfig}"`,
      ),
    );

    const parsed = sources.map((source) => parseConfiguration(source, location));

    expect(parsed).toMatchObject([
      { kind: 'valid', configuration: { agents: [{ harnessConfiguration: '/home/ada/x.json' }] } },
      { kind: 'valid', configuration: { agents: [{ harnessConfiguration: '/home/ada/x.json' }] } },
    ]);
  });

  it('reads ~// in a data directory and a skill folder as the home directory', () => {
    const source = lines(
      'version = 1',
      '[daemon]',
      'data_dir = "~//ripple-data"',
      '[skill]',
      'install = ["~//skills"]',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toMatchObject({
      kind: 'valid',
      configuration: {
        daemon: { dataDirectory: Maybe.some('/home/ada/ripple-data') },
        skillFolders: ['/home/ada/skills'],
      },
    });
  });

  it('refuses two agents declaring ~/x.json and ~//x.json as one harness configuration, at the line of the repeat', () => {
    const source = lines(
      'version = 1',
      '[[agent]]',
      'name = "coordinator"',
      'harness = "claude-code"',
      'mcp_config = "~/x.json"',
      '[[agent]]',
      'name = "builder-1"',
      'harness = "claude-code"',
      'mcp_config = "~//x.json"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        {
          line: 9,
          message: 'agent[1].mcp_config is already the harness configuration of agent[0].',
        },
      ],
    });
  });

  it('resolves a path from the home directory, and keeps an absolute path', () => {
    const source = lines(
      'version = 1',
      '[[agent]]',
      'name = "coordinator"',
      'harness = "claude-code"',
      'mcp_config = "~/.ripple/coordinator.mcp.json"',
      '[[agent]]',
      'name = "builder-1"',
      'harness = "opencode"',
      'mcp_config = "/srv/app/opencode.json"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toMatchObject({
      kind: 'valid',
      configuration: {
        agents: [
          { harnessConfiguration: '/home/ada/.ripple/coordinator.mcp.json' },
          { harnessConfiguration: '/srv/app/opencode.json' },
        ],
      },
    });
  });

  it('installs the skill in the two user folders for "user"', () => {
    const source = lines('version = 1', '[skill]', 'install = ["user", "app/.agents/skills"]');

    const parsed = parseConfiguration(source, location);

    expect(parsed).toMatchObject({
      kind: 'valid',
      configuration: {
        skillFolders: [
          '/home/ada/.agents/skills',
          '/home/ada/.claude/skills',
          '/work/team/app/.agents/skills',
        ],
      },
    });
  });

  it('installs the skill once in a folder named twice', () => {
    const source = lines(
      'version = 1',
      '[skill]',
      'install = ["user", "~/.claude/skills", "app/skills", "./app/skills"]',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toMatchObject({
      kind: 'valid',
      configuration: {
        skillFolders: [
          '/home/ada/.agents/skills',
          '/home/ada/.claude/skills',
          '/work/team/app/skills',
        ],
      },
    });
  });

  it("gives the daemon's port, data directory and wake setting", () => {
    const source = lines(
      'version = 1',
      '[daemon]',
      'port = 7480',
      'data_dir = "~/.local/share/ripple-team"',
      'wake = "herdr"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toMatchObject({
      kind: 'valid',
      configuration: {
        daemon: {
          port: Maybe.some(7480),
          dataDirectory: Maybe.some('/home/ada/.local/share/ripple-team'),
          wake: ['herdr'],
        },
      },
    });
  });

  // The wake setting's input space: a string is a one-path list (ADR 0024 keeps it valid).
  it.each([
    ['"herdr"', ['herdr']],
    ['"claude-code"', ['claude-code']],
    ['["herdr", "claude-code"]', ['herdr', 'claude-code']],
    ['["claude-code", "herdr"]', ['claude-code', 'herdr']],
    ['"opencode"', ['opencode']],
    ['"in-session"', ['in-session']],
    ['["herdr", "opencode", "claude-code"]', ['herdr', 'opencode', 'claude-code']],
  ])('reads wake = %s as the wake paths in that order', (value, wake) => {
    const parsed = parseConfiguration(
      lines('version = 1', '[daemon]', `wake = ${value}`),
      location,
    );

    expect(parsed).toMatchObject({ kind: 'valid', configuration: { daemon: { wake } } });
  });

  it.each([
    ['[]', 'daemon.wake must not be empty.'],
    ['["herdr", "herdr"]', 'daemon.wake must not repeat "herdr".'],
    ['"tmux"', 'daemon.wake must be "herdr", "claude-code", "opencode" or "in-session".'],
    ['["tmux"]', 'daemon.wake[0] must be "herdr", "claude-code", "opencode" or "in-session".'],
    ['[""]', 'daemon.wake[0] must be "herdr", "claude-code", "opencode" or "in-session".'],
    ['1', 'daemon.wake must be a string or an array.'],
    ['[1]', 'daemon.wake[0] must be a string.'],
    ['{}', 'daemon.wake must be a string or an array.'],
  ])('refuses wake = %s at its line', (value, message) => {
    const parsed = parseConfiguration(
      lines('version = 1', '[daemon]', `wake = ${value}`),
      location,
    );

    expect(parsed).toEqual({ kind: 'invalid', errors: [{ line: 3, message }] });
  });

  it('refuses a repeated name or harness configuration at the line of the repeat', () => {
    const source = lines(
      'version = 1',
      '[[agent]]',
      'name = "coordinator"',
      'harness = "claude-code"',
      'mcp_config = "team.mcp.json"',
      '[[agent]]',
      'name = "coordinator"',
      'harness = "claude-code"',
      'mcp_config = "./team.mcp.json"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 7, message: 'agent[1].name "coordinator" is already the name of agent[0].' },
        {
          line: 9,
          message: 'agent[1].mcp_config is already the harness configuration of agent[0].',
        },
      ],
    });
  });

  it('reports a repeat together with the schema violations, in line order', () => {
    const source = lines(
      'version = 1',
      '[[agent]]',
      'name = "coordinator"',
      'harness = "claude-code"',
      'mcp_config = "team.mcp.json"',
      'extra = 1',
      '[[agent]]',
      'name = "coordinator"',
      'harness = "claude-code"',
      'mcp_config = "team.mcp.json"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 6, message: 'Unknown key agent[0].extra: use name, harness or mcp_config.' },
        { line: 8, message: 'agent[1].name "coordinator" is already the name of agent[0].' },
        {
          line: 10,
          message: 'agent[1].mcp_config is already the harness configuration of agent[0].',
        },
      ],
    });
  });

  it('finds two harness configurations that differ only in case to be one file', () => {
    const source = lines(
      'version = 1',
      '[[agent]]',
      'name = "a"',
      'harness = "claude-code"',
      'mcp_config = "A/.mcp.json"',
      '[[agent]]',
      'name = "b"',
      'harness = "claude-code"',
      'mcp_config = "a/.mcp.json"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        {
          line: 9,
          message: 'agent[1].mcp_config is already the harness configuration of agent[0].',
        },
      ],
    });
  });

  it("gives a violation in an array element that element's line", () => {
    const source = lines('version = 1', '[skill]', 'install = [', '  "user",', '  "",', ']');

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [{ line: 5, message: 'skill.install[1] must not be empty.' }],
    });
  });

  it('refuses a date where a table belongs', () => {
    const source = lines('version = 1', 'daemon = 1979-05-27T07:32:00Z');

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [{ line: 2, message: 'daemon must be a table.' }],
    });
  });

  it('accepts the ports from 1 to 65535 and refuses the ones beyond', () => {
    const portsAccepted = [0, 1, 65535, 65536].map(
      (port) =>
        parseConfiguration(lines('version = 1', '[daemon]', `port = ${port}`), location).kind,
    );

    expect(portsAccepted).toEqual(['invalid', 'valid', 'valid', 'invalid']);
  });

  it('accepts exactly the agent names that Ripple registers', () => {
    const names = [
      'a',
      'builder-1',
      'b'.repeat(32),
      'b'.repeat(33),
      'builder-',
      'Builder',
      '1st',
      'ripple',
    ];

    const acceptedByFile = names.map(
      (name) =>
        parseConfiguration(
          lines(
            'version = 1',
            '[[agent]]',
            `name = "${name}"`,
            'harness = "opencode"',
            `mcp_config = "${name}.json"`,
          ),
          location,
        ).kind === 'valid',
    );
    const acceptedByRipple = names.map((name) => {
      try {
        AgentName.create(name);
        return true;
      } catch {
        return false;
      }
    });

    expect(acceptedByFile).toEqual(acceptedByRipple);
    expect(acceptedByFile).toEqual([true, true, true, false, false, false, false, false]);
  });

  it('reports every error, in line order', () => {
    const source = lines('version = 2', '[daemon]', 'port = "x"', '[[agnet]]');

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 1, message: 'version must be 1.' },
        { line: 3, message: 'daemon.port must be an integer.' },
        { line: 4, message: 'Unknown key agnet: use version, daemon, agent or skill.' },
      ],
    });
  });

  it('refuses a key that would reach the prototype of every table, with its line', () => {
    const sources = [
      lines('version = 1', '[__proto__.polluted]', 'y = 1'),
      lines('[__proto__]', 'version = 1'),
      lines(
        'version = 1',
        '[[__proto__.agent]]',
        'name = "x"',
        'harness = "claude-code"',
        'mcp_config = "a.json"',
      ),
      lines('version = 1', 'constructor = 1', 'daemon.prototype = 2'),
    ];

    const parsed = sources.map((source) => parseConfiguration(source, location));

    expect(parsed).toEqual([
      {
        kind: 'invalid',
        errors: [{ line: 2, message: 'The key __proto__ is not allowed.' }],
      },
      {
        kind: 'invalid',
        errors: [{ line: 1, message: 'The key __proto__ is not allowed.' }],
      },
      {
        kind: 'invalid',
        errors: [{ line: 2, message: 'The key __proto__ is not allowed.' }],
      },
      {
        kind: 'invalid',
        errors: [
          { line: 2, message: 'The key constructor is not allowed.' },
          { line: 3, message: 'The key prototype is not allowed.' },
        ],
      },
    ]);
  });

  it('leaves the prototype of every object as it was', () => {
    const source = lines('version = 1', '[__proto__.polluted]', 'y = 1');

    parseConfiguration(source, location);

    expect(Reflect.get({}, 'polluted')).toBeUndefined();
  });
});
