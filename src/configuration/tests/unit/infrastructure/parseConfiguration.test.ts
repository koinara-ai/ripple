import { describe, expect, it } from 'bun:test';
import {
  type ParsedConfiguration,
  type ProgramKind,
  parseConfiguration,
} from '@/configuration/infrastructure/file/parseConfiguration';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { Maybe } from '@/shared/domain/Maybe';

// The programs this machine has, by path, and the commands on its PATH.
const programs = new Map<string, ProgramKind>([
  ['/work/team/hooks/scan', 'program'],
  ['/work/hooks/scan', 'program'],
  ['/home/ada/bin/scan', 'program'],
  ['/usr/local/bin/gitleaks', 'program'],
  ['/work/team/hooks/plain', 'not executable'],
  ['/work/team/hooks', 'folder'],
  ['/work/team/hooks\\scan', 'program'],
]);
const onPath = new Map([['gitleaks', '/usr/local/bin/gitleaks']]);

const location = {
  directory: '/work/team',
  homeDirectory: '/home/ada',
  userSkillFolders: ['/home/ada/.agents/skills', '/home/ada/.claude/skills'],
  programAt: (path: string): ProgramKind => programs.get(path) ?? 'missing',
  which: (name: string) => Maybe.fromNullable(onPath.get(name)),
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
        hooks: hookSetOf([]),
        directory: '/work/team',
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
        { line: 4, message: 'Unknown key agnet: use version, daemon, agent, skill or hook.' },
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

describe('Parsing the hooks of a configuration file', () => {
  const chainsOf = (parsed: ParsedConfiguration) => {
    if (parsed.kind === 'invalid') {
      throw new Error(`The file is invalid: ${JSON.stringify(parsed.errors)}`);
    }
    const { hooks } = parsed.configuration;
    return (['send', 'deliver'] as const).map((gate) =>
      hooks.chainOf(gate).map((hook) => hook.name.value),
    );
  };

  it('gives the default hooks to a file with no hook', () => {
    const parsed = parseConfiguration(lines('version = 1'), location);

    expect(chainsOf(parsed)).toEqual([[], ['loop-guard']]);
  });

  it("yields the file's hooks, in file order, after the default hooks", () => {
    const source = lines(
      'version = 1',
      '',
      '[[hook]]',
      'name = "outside"',
      'on = "send"',
      'to = "external-*"',
      'decide = "refuse"',
      'reason = "No messages leave the team."',
      'tell_sender = true',
      '',
      '[[hook]]',
      'name = "review"',
      'on = "deliver"',
      'from = "builder-*"',
      'kind = "result"',
      'decide = "hold"',
      'reason = "A lead checks results first."',
      'rate = { messages = 3, seconds = 600 }',
    );

    const parsed = parseConfiguration(source, location);

    expect(chainsOf(parsed)).toEqual([['outside'], ['loop-guard', 'review']]);
  });

  it('yields no hook when the file turns loop-guard off', () => {
    const source = lines('version = 1', '[[hook]]', 'name = "loop-guard"', 'off = true');

    const parsed = parseConfiguration(source, location);

    expect(chainsOf(parsed)).toEqual([[], []]);
  });

  it('gives every hook refusal at its line, in line order, a missing key at its table', () => {
    const source = lines(
      'version = 1',
      '[[hook]]',
      'name = "outside"',
      'decide = "refuse"',
      'reason = "No."',
      '[[hook]]',
      'name = "wait"',
      'on = "send"',
      'decide = "hold"',
      'reason = "Check it."',
      '[[hook]]',
      'name = "outside"',
      'on = "deliver"',
      'decide = "accept"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        {
          line: 2,
          message: 'hook[0].on is missing: name the hook point, send, deliver or an audit point.',
        },
        { line: 9, message: 'hook[1].decide cannot be hold on send: refuse instead.' },
        { line: 12, message: 'hook[2].name "outside" is already the name of hook[0].' },
      ],
    });
  });

  it('refuses a key the schema does not know by name, at its line', () => {
    const source = lines(
      'version = 1',
      '[[hook]]',
      'name = "scan"',
      'on = "send"',
      'command = ["scan"]',
      '[[hook]]',
      'name = "wait"',
      'on = "deliver"',
      'decide = "hold"',
      'reson = "Typo."',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toMatchObject({
      kind: 'invalid',
      errors: [
        { line: 5, message: expect.stringMatching(/^Unknown key hook\[0\]\.command: use /) },
        { line: 10, message: expect.stringMatching(/^Unknown key hook\[1\]\.reson: use /) },
      ],
    });
  });

  it('refuses tell_sender and off that are not true or false, at their lines', () => {
    const source = lines(
      'version = 1',
      '[[hook]]',
      'name = "wait"',
      'on = "deliver"',
      'decide = "hold"',
      'reason = "Check it."',
      'tell_sender = "yes"',
      '[[hook]]',
      'name = "loop-guard"',
      'off = 1',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 7, message: 'hook[0].tell_sender must be true or false.' },
        { line: 10, message: 'hook[1].off must be true or false.' },
      ],
    });
  });

  // Every key of a hook, with a wrong type and a wrong value, at each level: the schema answers
  // for the type, and messaging's rules for the value.
  const accepted = ['name = "wait"', 'on = "deliver"', 'decide = "hold"', 'reason = "Check it."'];
  it.each<[string, string[], number, string]>([
    [
      'a hook with no name',
      ['on = "deliver"', 'decide = "accept"'],
      2,
      'Missing key hook[0].name.',
    ],
    [
      'name = 1',
      ['name = 1', 'on = "deliver"', 'decide = "accept"'],
      3,
      'hook[0].name must be a string.',
    ],
    [
      'name = "Scan"',
      ['name = "Scan"', 'on = "deliver"', 'decide = "accept"'],
      3,
      'hook[0].name "Scan" is not a valid hook name: use 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".',
    ],
    [
      'on = 1',
      ['name = "wait"', 'on = 1', 'decide = "accept"'],
      4,
      'hook[0].on must be "send", "deliver", "sent", "refused", "held", "released", "rejected", "read" or "acknowledged".',
    ],
    ['from = 1', [...accepted, 'from = 1'], 7, 'hook[0].from must be a string.'],
    [
      'from = "Builder-*"',
      [...accepted, 'from = "Builder-*"'],
      7,
      'hook[0].from must be an agent name, with a trailing * allowed: "Builder-*" is not.',
    ],
    ['to = 1', [...accepted, 'to = 1'], 7, 'hook[0].to must be a string.'],
    [
      'to = "**"',
      [...accepted, 'to = "**"'],
      7,
      'hook[0].to must be an agent name, with a trailing * allowed: "**" is not.',
    ],
    ['kind = 1', [...accepted, 'kind = 1'], 7, 'hook[0].kind must be a string.'],
    [
      'kind = "memo"',
      [...accepted, 'kind = "memo"'],
      7,
      'hook[0].kind must be note, question, answer or result.',
    ],
    [
      'decide = 1',
      ['name = "wait"', 'on = "deliver"', 'decide = 1'],
      5,
      'hook[0].decide must be "accept", "refuse" or "hold".',
    ],
    [
      'decide = "allow"',
      ['name = "wait"', 'on = "deliver"', 'decide = "allow"'],
      5,
      'hook[0].decide must be "accept", "refuse" or "hold".',
    ],
    [
      'reason = 1',
      ['name = "wait"', 'on = "deliver"', 'decide = "hold"', 'reason = 1'],
      6,
      'hook[0].reason must be a string.',
    ],
    [
      'reason = "  "',
      ['name = "wait"', 'on = "deliver"', 'decide = "hold"', 'reason = "  "'],
      6,
      'hook[0].reason is missing or empty: say why the hook refuses or holds.',
    ],
    ['rate = 3', [...accepted, 'rate = 3'], 7, 'hook[0].rate must be a table.'],
    [
      'rate with no seconds',
      [...accepted, 'rate = { messages = 3 }'],
      7,
      'Missing key hook[0].rate.seconds.',
    ],
    [
      'rate.messages = 1.5',
      [...accepted, 'rate = { messages = 1.5, seconds = 6 }'],
      7,
      'hook[0].rate.messages must be an integer.',
    ],
    [
      'rate.seconds = "6"',
      [...accepted, 'rate = { messages = 3, seconds = "6" }'],
      7,
      'hook[0].rate.seconds must be an integer.',
    ],
    [
      'rate.window = 1',
      [...accepted, 'rate = { messages = 3, seconds = 6, window = 1 }'],
      7,
      'Unknown key hook[0].rate.window: use messages or seconds.',
    ],
    [
      'rate.messages = 0',
      [...accepted, 'rate = { messages = 0, seconds = 6 }'],
      7,
      'hook[0].rate must hold whole numbers: messages from 1 to 10000, seconds from 1 to 86400.',
    ],
    [
      'tell_sender = "yes"',
      [...accepted, 'tell_sender = "yes"'],
      7,
      'hook[0].tell_sender must be true or false.',
    ],
    ['off = 1', ['name = "loop-guard"', 'off = 1'], 4, 'hook[0].off must be true or false.'],
    ['off = false', ['name = "loop-guard"', 'off = false'], 4, 'hook[0].off takes only true.'],
  ])('refuses %s at its line', (_, keys, line, message) => {
    const parsed = parseConfiguration(lines('version = 1', '[[hook]]', ...keys), location);

    expect(parsed).toEqual({ kind: 'invalid', errors: [{ line, message }] });
  });

  it.each([
    [
      'a single [hook] table',
      lines('version = 1', '[hook]', 'name = "wait"'),
      'hook must be an array.',
    ],
    ['hook = "wait"', lines('version = 1', 'hook = "wait"'), 'hook must be an array.'],
    ['hook = [1]', lines('version = 1', 'hook = [1]'), 'hook[0] must be a table.'],
  ])('refuses %s at its line', (_, source, message) => {
    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({ kind: 'invalid', errors: [{ line: 2, message }] });
  });

  it('names every key a hook takes when it refuses an unknown one', () => {
    const source = lines('version = 1', '[[hook]]', 'name = "wait"', 'reson = "Typo."');

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        {
          line: 4,
          message:
            'Unknown key hook[0].reson: use name, on, from, to, kind, run, decide, reason, rate, timeout_ms, on_failure, tell_sender or off.',
        },
      ],
    });
  });

  it('gives the refusals in line order, whatever order the hook rules find them in', () => {
    const source = lines(
      'version = 1',
      '[[hook]]',
      'name = "wait"',
      'on = "deliver"',
      'decide = "accept"',
      '[[hook]]',
      'name = "wait"',
      'on = "deliver"',
      'decide = "accept"',
      '[[hook]]',
      'on = "send"',
      'decide = "hold"',
      'reason = "Check it."',
      'name = "Late"',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 7, message: 'hook[1].name "wait" is already the name of hook[0].' },
        { line: 12, message: 'hook[2].decide cannot be hold on send: refuse instead.' },
        {
          line: 14,
          message:
            'hook[2].name "Late" is not a valid hook name: use 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".',
        },
      ],
    });
  });

  it('shows only the schema errors of a file that also breaks a hook rule', () => {
    const source = lines(
      'version = 1',
      '[[hook]]',
      'name = "wait"',
      'on = "send"',
      'decide = "hold"',
      'reason = "Check it."',
      '[[hook]]',
      'name = "late"',
      'on = "arrive"',
      'decide = "refuse"',
      'reason = "No."',
    );

    const parsed = parseConfiguration(source, location);

    expect(parsed).toMatchObject({
      kind: 'invalid',
      errors: [{ line: 9, message: expect.stringMatching(/^hook\[1\]\.on must be /) }],
    });
  });
});

describe('Parsing the audit hooks of a configuration file', () => {
  const auditHook = (on: string, ...keys: string[]) =>
    lines('version = 1', '[[hook]]', 'name = "audit"', `on = "${on}"`, ...keys);

  it.each(['sent', 'refused', 'held', 'released', 'rejected', 'read', 'acknowledged'])(
    'takes an audit hook on %s, with run resolved against the file folder',
    (on) => {
      const parsed = parseConfiguration(auditHook(on, 'run = ["./hooks/scan", "-v"]'), location);

      expect(parsed.kind).toBe('valid');
      const hooks = parsed.kind === 'valid' ? parsed.configuration.hooks.auditHooks() : [];
      expect(hooks.map((hook) => hook.toPrimitives())).toEqual([
        expect.objectContaining({ name: 'audit', on, run: ['/work/team/hooks/scan', '-v'] }),
      ]);
    },
  );

  it('refuses on = "sending" as a value the schema does not know', () => {
    const parsed = parseConfiguration(auditHook('sending', 'run = ["./hooks/scan"]'), location);

    expect(parsed).toMatchObject({
      kind: 'invalid',
      errors: [{ line: 4, message: expect.stringMatching(/^hook\[0\]\.on must be "send", /) }],
    });
  });

  it('refuses an audit hook that decides, at its line', () => {
    const parsed = parseConfiguration(auditHook('read', 'decide = "accept"'), location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 5, message: 'hook[0].decide is for gates only: an audit hook runs a command.' },
      ],
    });
  });

  it.each([
    ['tell_sender = true', 'hook[0].tell_sender is for gates only.'],
    ['on_failure = "open"', 'hook[0].on_failure goes only with run, on a gate.'],
    ['rate = { messages = 3, seconds = 60 }', 'hook[0].rate goes only with decide.'],
  ])('refuses an audit hook with %s at its line', (key, message) => {
    const parsed = parseConfiguration(auditHook('read', 'run = ["./hooks/scan"]', key), location);

    expect(parsed).toEqual({ kind: 'invalid', errors: [{ line: 6, message }] });
  });

  it('refuses an audit hook whose run names no program, as a gate hook', () => {
    const parsed = parseConfiguration(auditHook('read', 'run = ["./hooks/missing"]'), location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 5, message: 'hook[0].run names /work/team/hooks/missing, which does not exist.' },
      ],
    });
  });
});

describe('Parsing the command hooks of a configuration file', () => {
  const hook = (...keys: string[]) =>
    lines('version = 1', '[[hook]]', 'name = "scan"', 'on = "send"', ...keys);

  const commandOf = (parsed: ParsedConfiguration) => {
    if (parsed.kind === 'invalid') {
      throw new Error(parsed.errors.map(({ message }) => message).join('\n'));
    }
    return parsed.configuration.hooks.chainOf('send').map((each) => each.toPrimitives());
  };

  it.each([
    ['run = []', 5, 'hook[0].run must not be empty.'],
    ['run = [""]', 5, 'hook[0].run[0] must not be empty.'],
    ['run = "scan"', 5, 'hook[0].run must be an array.'],
    ['run = [5]', 5, 'hook[0].run[0] must be a string.'],
    ['timeout_ms = "5"', 6, 'hook[0].timeout_ms must be an integer.'],
    ['on_failure = "maybe"', 6, 'hook[0].on_failure must be "closed" or "open".'],
  ])('refuses %s at its line', (key, line, message) => {
    const keys = key.startsWith('run') ? [key] : ['run = ["./hooks/scan"]', key];

    const parsed = parseConfiguration(hook(...keys), location);

    expect(parsed).toEqual({ kind: 'invalid', errors: [{ line, message }] });
  });

  it('takes run, timeout_ms and on_failure, with run resolved against the file folder', () => {
    const parsed = parseConfiguration(
      hook('run = ["./hooks/scan", "--strict"]', 'timeout_ms = 800', 'on_failure = "open"'),
      location,
    );

    expect(commandOf(parsed)).toEqual([
      expect.objectContaining({
        name: 'scan',
        run: ['/work/team/hooks/scan', '--strict'],
        timeoutMs: 800,
        onFailure: 'open',
      }),
    ]);
  });

  it("still gives messaging's rules on a command hook at their lines", () => {
    const parsed = parseConfiguration(
      hook('run = ["./hooks/scan"]', 'decide = "accept"', 'timeout_ms = 40000'),
      location,
    );

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        {
          line: 5,
          message:
            'hook[0].run cannot go with decide: a hook runs a command or decides itself, not both.',
        },
        { line: 7, message: 'hook[0].timeout_ms must be a whole number from 1 to 30000.' },
      ],
    });
  });

  it('gives a run that names no program beside the other refusals of its hooks, in line order', () => {
    const parsed = parseConfiguration(
      hook('run = ["./hooks/missing"]', 'timeout_ms = 40000'),
      location,
    );

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 5, message: 'hook[0].run names /work/team/hooks/missing, which does not exist.' },
        { line: 6, message: 'hook[0].timeout_ms must be a whole number from 1 to 30000.' },
      ],
    });
  });

  it.each([
    ['an absolute path', '/work/team/hooks/scan', '/work/team/hooks/scan'],
    ['a path from the file folder', './hooks/scan', '/work/team/hooks/scan'],
    ['a path up from the file folder', '../hooks/scan', '/work/hooks/scan'],
    ['a path from the home directory', '~/bin/scan', '/home/ada/bin/scan'],
    ['a path with a separator', 'hooks/scan', '/work/team/hooks/scan'],
    ['a bare name on PATH', 'gitleaks', '/usr/local/bin/gitleaks'],
    ['a path with a Windows separator', 'hooks\\scan', '/work/team/hooks\\scan'],
  ])('resolves %s', (_case, first, resolved) => {
    const parsed = parseConfiguration(hook(`run = ['${first}']`), location);

    expect(commandOf(parsed)).toEqual([expect.objectContaining({ run: [resolved] })]);
  });

  it.each([
    [
      'a missing path',
      './hooks/missing',
      'hook[0].run names /work/team/hooks/missing, which does not exist.',
    ],
    [
      'a file without the execute bit',
      './hooks/plain',
      'hook[0].run names /work/team/hooks/plain, which is not executable.',
    ],
    [
      'a folder',
      './hooks',
      'hook[0].run names /work/team/hooks, which is a folder, not a program.',
    ],
    [
      'a bare name not on PATH',
      'trufflehog',
      'hook[0].run names trufflehog, which is not on PATH.',
    ],
  ])('refuses %s at the line of run', (_case, first, message) => {
    const parsed = parseConfiguration(hook(`run = ["${first}"]`), location);

    expect(parsed).toEqual({ kind: 'invalid', errors: [{ line: 5, message }] });
  });

  it('refuses each hook whose run names no program at its own line', () => {
    const parsed = parseConfiguration(
      lines(
        hook('run = ["./hooks/missing"]'),
        '[[hook]]',
        'name = "lint"',
        'on = "send"',
        'run = ["trufflehog"]',
      ),
      location,
    );

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [
        { line: 5, message: 'hook[0].run names /work/team/hooks/missing, which does not exist.' },
        { line: 10, message: 'hook[1].run names trufflehog, which is not on PATH.' },
      ],
    });
  });

  it.each([
    ['a path', './hooks/\\u001b[2Jscan\\u202e', '/work/team/hooks/ [2Jscan , which does not exist'],
    ['a bare name', 'scan\\u0007\\nnext', 'scan  next, which is not on PATH'],
  ])('names %s with its control and format characters as spaces', (_case, first, named) => {
    const parsed = parseConfiguration(hook(`run = ["${first}"]`), location);

    expect(parsed).toEqual({
      kind: 'invalid',
      errors: [{ line: 5, message: `hook[0].run names ${named}.` }],
    });
  });
});
