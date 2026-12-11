import { describe, expect, it } from 'bun:test';
import { TomlDocument } from '@/configuration/infrastructure/file/TomlDocument';

const documentOf = (...lines: string[]) => {
  const reading = TomlDocument.read(`${lines.join('\n')}\n`);
  if (reading.kind !== 'document') {
    throw new Error(`expected a document, got ${JSON.stringify(reading)}`);
  }
  return reading.document;
};

describe('A TOML document', () => {
  it('reads the value of its tables and arrays of tables', () => {
    const document = documentOf(
      'version = 1',
      '[[agent]]',
      'name = "a"',
      '[[agent]]',
      'name = "b"',
    );

    const value = document.value();

    expect(value).toEqual({ version: 1, agent: [{ name: 'a' }, { name: 'b' }] });
  });

  it('gives the line of a key in a table, and of the table itself', () => {
    const document = documentOf('version = 1', '', '[daemon]', 'port = 7475');

    const lines = [document.lineOf(['daemon']), document.lineOf(['daemon', 'port'])];

    expect(lines).toEqual([3, 4]);
  });

  it('gives the line of a key in the second table of an array', () => {
    const document = documentOf('[[agent]]', 'name = "a"', '[[agent]]', 'name = "b"');

    const line = document.lineOf(['agent', 1, 'name']);

    expect(line).toBe(4);
  });

  it('gives the line of a dotted key and of a key in an inline table', () => {
    const document = documentOf('daemon.port = 7475', 'skill = { install = ["user"] }');

    const lines = [document.lineOf(['daemon', 'port']), document.lineOf(['skill', 'install', 0])];

    expect(lines).toEqual([1, 2]);
  });

  it('gives each element of an array inside an inline table its own line', () => {
    const document = documentOf('skill = { install = [', '  "user",', '  "skills",', '] }');

    const lines = [
      document.lineOf(['skill', 'install', 0]),
      document.lineOf(['skill', 'install', 1]),
    ];

    expect(lines).toEqual([2, 3]);
  });

  it('gives an array of tables the line of its first table', () => {
    const document = documentOf(
      'version = 1',
      '[[agent]]',
      'name = "a"',
      '[[agent]]',
      'name = "b"',
    );

    const line = document.lineOf(['agent']);

    expect(line).toBe(2);
  });

  it('gives the line of a quoted key', () => {
    const document = documentOf('[daemon]', '"data_dir" = "data"');

    const line = document.lineOf(['daemon', 'data_dir']);

    expect(line).toBe(2);
  });

  it('gives a missing key the line of its deepest table, and line 1 at the top', () => {
    const document = documentOf('version = 1', '[[agent]]', 'name = "a"');

    const lines = [document.lineOf(['agent', 0, 'harness']), document.lineOf(['skill'])];

    expect(lines).toEqual([2, 1]);
  });

  it("gives a syntax error its line and the parser's message", () => {
    const reading = TomlDocument.read('version = 1\nversion = 2\n');

    expect(reading).toEqual({
      kind: 'syntaxError',
      line: 2,
      message: 'Defining a key multiple times is invalid.',
    });
  });

  it('refuses every key part that names a prototype, in a header, a dotted key or an inline table', () => {
    const reading = TomlDocument.read('[a.__proto__]\nx.constructor = 1\ny = { prototype = 2 }\n');

    expect(reading).toEqual({
      kind: 'forbiddenKeys',
      errors: [
        { line: 1, message: 'The key __proto__ is not allowed.' },
        { line: 2, message: 'The key constructor is not allowed.' },
        { line: 3, message: 'The key prototype is not allowed.' },
      ],
    });
  });

  it('refuses arrays and inline tables nested past its limit, at the line of the one too deep', () => {
    const reading = TomlDocument.read(
      `version = 1\nx = [\n${'['.repeat(20000)}${']'.repeat(20001)}\n`,
    );

    expect(reading).toEqual({
      kind: 'syntaxError',
      line: 3,
      message: 'Arrays and inline tables nest at most 100 deep.',
    });
  });

  it('counts no bracket inside a string or a comment toward that limit', () => {
    const brackets = '['.repeat(101);
    const source = [
      `a = "${brackets} \\" ${brackets}"`,
      `b = '${brackets}'`,
      `c = """\n${brackets}\n"""`,
      `d = '''\n${brackets}\n'''`,
      `# ${brackets}`,
    ].join('\n');

    const reading = TomlDocument.read(`${source}\n`);

    expect(reading.kind).toBe('document');
  });

  it('accepts arrays nested exactly 100 deep', () => {
    const reading = TomlDocument.read(`x = ${'['.repeat(100)}${']'.repeat(100)}\n`);

    expect(reading.kind).toBe('document');
  });

  it('refuses arrays nested 101 deep', () => {
    const reading = TomlDocument.read(`x = ${'['.repeat(101)}${']'.repeat(101)}\n`);

    expect(reading).toEqual({
      kind: 'syntaxError',
      line: 1,
      message: 'Arrays and inline tables nest at most 100 deep.',
    });
  });

  it('refuses a quoted or escaped key that names a prototype', () => {
    const sources = ['"__proto__" = 1', "'constructor' = 2", '"\\u005F_proto__" = 3'];

    const readings = sources.map((source) => TomlDocument.read(`${source}\n`));

    expect(readings).toEqual([
      {
        kind: 'forbiddenKeys',
        errors: [{ line: 1, message: 'The key __proto__ is not allowed.' }],
      },
      {
        kind: 'forbiddenKeys',
        errors: [{ line: 1, message: 'The key constructor is not allowed.' }],
      },
      {
        kind: 'forbiddenKeys',
        errors: [{ line: 1, message: 'The key __proto__ is not allowed.' }],
      },
    ]);
  });

  it('refuses a key that names a prototype in a table inside an array', () => {
    const sources = ['x = [{ __proto__ = 1 }]', '[skill]\ninstall = [{ constructor = 1 }]'];

    const readings = sources.map((source) => TomlDocument.read(`${source}\n`));

    expect(readings).toEqual([
      {
        kind: 'forbiddenKeys',
        errors: [{ line: 1, message: 'The key __proto__ is not allowed.' }],
      },
      {
        kind: 'forbiddenKeys',
        errors: [{ line: 2, message: 'The key constructor is not allowed.' }],
      },
    ]);
  });

  it('refuses inline tables nested 101 deep', () => {
    const reading = TomlDocument.read(`x = ${'{ a = '.repeat(101)}1${' }'.repeat(101)}\n`);

    expect(reading).toEqual({
      kind: 'syntaxError',
      line: 1,
      message: 'Arrays and inline tables nest at most 100 deep.',
    });
  });

  it('refuses nesting that passes the limit across lines, at the line where it does', () => {
    const reading = TomlDocument.read(
      `x = ${'['.repeat(60)}\n${'['.repeat(41)}${']'.repeat(101)}\n`,
    );

    expect(reading).toEqual({
      kind: 'syntaxError',
      line: 2,
      message: 'Arrays and inline tables nest at most 100 deep.',
    });
  });

  it('accepts more than 100 arrays side by side', () => {
    const reading = TomlDocument.read(`x = [${'[], '.repeat(150)}]\n`);

    expect(reading.kind).toBe('document');
  });

  it('accepts more than 100 inline tables side by side', () => {
    const reading = TomlDocument.read(`x = [${'{}, '.repeat(150)}]\n`);

    expect(reading.kind).toBe('document');
  });
});
