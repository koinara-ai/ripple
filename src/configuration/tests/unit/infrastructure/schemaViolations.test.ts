import { describe, expect, it } from 'bun:test';
import { findSchemaViolations } from '@/configuration/infrastructure/file/schemaViolations';

const portSchema = {
  type: 'object',
  properties: { port: { type: 'integer' } },
};

describe('The violations of a JSON Schema', () => {
  it('finds none in a value that satisfies the schema', () => {
    const value = { port: 7475 };

    const violations = findSchemaViolations(portSchema, value);

    expect(violations).toEqual([]);
  });

  it('says which type a value of the wrong type must be', () => {
    const value = { port: '7475' };

    const violations = findSchemaViolations(portSchema, value);

    expect(violations).toEqual([{ path: ['port'], message: 'port must be an integer.' }]);
  });

  it('says that a value must be an array or a string', () => {
    const schema = {
      type: 'object',
      properties: { agent: { type: 'array' }, mcp_config: { type: 'string' } },
    };

    const violations = findSchemaViolations(schema, { agent: { name: 'a' }, mcp_config: 7 });

    expect(violations).toEqual([
      { path: ['agent'], message: 'agent must be an array.' },
      { path: ['mcp_config'], message: 'mcp_config must be a string.' },
    ]);
  });

  const flagSchema = { type: 'object', properties: { off: { type: 'boolean' } } };

  it('says that a value must be true or false', () => {
    const violations = findSchemaViolations(flagSchema, { off: 'true' });

    expect(violations).toEqual([{ path: ['off'], message: 'off must be true or false.' }]);
  });

  it.each([true, false])('finds none in %p where true or false belongs', (off) => {
    expect(findSchemaViolations(flagSchema, { off })).toEqual([]);
  });

  it('names true or false among the types of the alternatives a value fits none of', () => {
    const schema = {
      type: 'object',
      properties: { tell: { anyOf: [{ type: 'boolean' }, { type: 'string' }] } },
    };

    const violations = findSchemaViolations(schema, { tell: 1 });

    expect(violations).toEqual([
      { path: ['tell'], message: 'tell must be true or false or a string.' },
    ]);
  });

  it('names a missing required key', () => {
    const schema = { ...portSchema, required: ['port'] };

    const violations = findSchemaViolations(schema, {});

    expect(violations).toEqual([{ path: ['port'], message: 'Missing key port.' }]);
  });

  it('names an unknown key and the keys allowed', () => {
    const schema = {
      type: 'object',
      additionalProperties: false,
      properties: { port: {}, data_dir: {}, wake: {} },
    };

    const violations = findSchemaViolations(schema, { prot: 7475 });

    expect(violations).toEqual([
      { path: ['prot'], message: 'Unknown key prot: use port, data_dir or wake.' },
    ]);
  });

  it('gives the full path of a violation in a nested table', () => {
    const schema = { type: 'object', properties: { daemon: portSchema } };

    const violations = findSchemaViolations(schema, { daemon: { port: 'x' } });

    expect(violations).toEqual([
      { path: ['daemon', 'port'], message: 'daemon.port must be an integer.' },
    ]);
  });

  it('gives the index of a violation in an array item', () => {
    const schema = {
      type: 'object',
      properties: { agent: { type: 'array', items: { type: 'object', required: ['harness'] } } },
    };

    const violations = findSchemaViolations(schema, { agent: [{ harness: 'x' }, {}] });

    expect(violations).toEqual([
      { path: ['agent', 1, 'harness'], message: 'Missing key agent[1].harness.' },
    ]);
  });

  it('says the one value a constant allows', () => {
    const schema = { type: 'object', properties: { version: { const: 1 } } };

    const violations = findSchemaViolations(schema, { version: 2 });

    expect(violations).toEqual([{ path: ['version'], message: 'version must be 1.' }]);
  });

  it('lists the values an enumeration allows', () => {
    const schema = {
      type: 'object',
      properties: { harness: { enum: ['claude-code', 'opencode'] } },
    };

    const violations = findSchemaViolations(schema, { harness: 'codex' });

    expect(violations).toEqual([
      { path: ['harness'], message: 'harness must be "claude-code" or "opencode".' },
    ]);
  });

  it('names the one value an enumeration of one allows', () => {
    const schema = { type: 'object', properties: { wake: { enum: ['herdr'] } } };

    const violations = findSchemaViolations(schema, { wake: 'tmux' });

    expect(violations).toEqual([{ path: ['wake'], message: 'wake must be "herdr".' }]);
  });

  it('says the bounds of a number', () => {
    const schema = {
      type: 'object',
      properties: { low: { minimum: 1 }, high: { maximum: 65535 }, fine: { minimum: 1 } },
    };

    const violations = findSchemaViolations(schema, { low: 0, high: 70000, fine: 1 });

    expect(violations).toEqual([
      { path: ['low'], message: 'low must be at least 1.' },
      { path: ['high'], message: 'high must be at most 65535.' },
    ]);
  });

  it('refuses an empty string where one character is the minimum', () => {
    const schema = { type: 'object', properties: { mcp_config: { type: 'string', minLength: 1 } } };

    const violations = findSchemaViolations(schema, { mcp_config: '' });

    expect(violations).toEqual([
      { path: ['mcp_config'], message: 'mcp_config must not be empty.' },
    ]);
  });

  it("words a pattern's violation with its error message", () => {
    const schema = {
      type: 'object',
      properties: {
        name: { pattern: '^[a-z]+$', patternErrorMessage: 'must be lowercase letters' },
      },
    };

    const violations = findSchemaViolations(schema, { name: 'Builder' });

    expect(violations).toEqual([{ path: ['name'], message: 'name must be lowercase letters.' }]);
  });

  it('says the value a negated constant forbids', () => {
    const schema = { type: 'object', properties: { name: { not: { const: 'ripple' } } } };

    const violations = findSchemaViolations(schema, { name: 'ripple' });

    expect(violations).toEqual([{ path: ['name'], message: 'name must not be "ripple".' }]);
  });

  it('stops checking a value of the wrong type', () => {
    const schema = {
      type: 'object',
      properties: { port: { type: 'integer', minimum: 1 } },
    };

    const violations = findSchemaViolations(schema, { port: -1.5 });

    expect(violations).toEqual([{ path: ['port'], message: 'port must be an integer.' }]);
  });

  it('refuses a schema keyword it does not know', () => {
    const schema = { type: 'object', properties: { url: { format: 'uri' } } };

    const checking = () => findSchemaViolations(schema, { url: 'x' });

    expect(checking).toThrow('The schema uses format, which this validator does not check.');
  });

  it('refuses a schema type it does not know', () => {
    const schema = { type: 'object', properties: { on: { type: 'number' } } };

    const checking = () => findSchemaViolations(schema, { on: 1.5 });

    expect(checking).toThrow('The schema uses type number, which this validator does not check.');
  });

  it('refuses an unknown keyword even under a key the value lacks', () => {
    const schema = { type: 'object', properties: { daemon: { items: { format: 'uri' } } } };

    const checking = () => findSchemaViolations(schema, {});

    expect(checking).toThrow('The schema uses format, which this validator does not check.');
  });

  it('refuses an unknown keyword inside an alternative', () => {
    const schema = { type: 'object', properties: { wake: { anyOf: [{ format: 'uri' }] } } };

    const checking = () => findSchemaViolations(schema, {});

    expect(checking).toThrow('The schema uses format, which this validator does not check.');
  });

  describe('alternatives', () => {
    const oneOrMany = {
      type: 'object',
      properties: {
        wake: {
          anyOf: [
            { type: 'string', enum: ['herdr', 'claude-code'] },
            { type: 'array', items: { type: 'string' }, minItems: 1 },
          ],
        },
      },
    };

    it.each([
      ['a string', 'herdr'],
      ['an array', ['herdr']],
    ])('accepts a value that one alternative accepts: %s', (_case, wake) => {
      expect(findSchemaViolations(oneOrMany, { wake })).toEqual([]);
    });

    it("reports the violations of the alternative of the value's type", () => {
      const violations = findSchemaViolations(oneOrMany, { wake: 'tmux' });

      expect(violations).toEqual([
        { path: ['wake'], message: 'wake must be "herdr" or "claude-code".' },
      ]);
    });

    it('reports them inside an array too', () => {
      const violations = findSchemaViolations(oneOrMany, { wake: [1] });

      expect(violations).toEqual([{ path: ['wake', 0], message: 'wake[0] must be a string.' }]);
    });

    it('accepts a value that a later alternative of the same type accepts', () => {
      const schema = {
        type: 'object',
        properties: {
          name: {
            anyOf: [
              { type: 'string', enum: ['a'] },
              { type: 'string', minLength: 3 },
            ],
          },
        },
      };

      expect(findSchemaViolations(schema, { name: 'long' })).toEqual([]);
    });

    it('reports the violations of an alternative of any type', () => {
      const schema = {
        type: 'object',
        properties: { wake: { anyOf: [{ type: 'array' }, { enum: ['herdr'] }] } },
      };

      const violations = findSchemaViolations(schema, { wake: 'tmux' });

      expect(violations).toEqual([{ path: ['wake'], message: 'wake must be "herdr".' }]);
    });

    it("names every alternative's type for a value of none of them", () => {
      const violations = findSchemaViolations(oneOrMany, { wake: 1 });

      expect(violations).toEqual([
        { path: ['wake'], message: 'wake must be a string or an array.' },
      ]);
    });
  });

  it('refuses an empty array where one item is the minimum, and checks nothing else for it', () => {
    const schema = {
      type: 'object',
      properties: {
        wake: { type: 'array', minItems: 1 },
        text: { minItems: 1 },
        free: { type: 'array' },
      },
    };

    const violations = findSchemaViolations(schema, { wake: [], text: '', free: [] });

    expect(violations).toEqual([{ path: ['wake'], message: 'wake must not be empty.' }]);
  });

  it('says how many items an array needs when the minimum is above one', () => {
    const schema = { type: 'object', properties: { pair: { type: 'array', minItems: 2 } } };

    const violations = findSchemaViolations(schema, { pair: ['a'] });

    expect(violations).toEqual([{ path: ['pair'], message: 'pair must hold at least 2 items.' }]);
  });

  it('names the first value an array of unique items repeats', () => {
    const schema = {
      type: 'object',
      properties: {
        wake: { type: 'array', uniqueItems: true },
        fine: { uniqueItems: true },
        free: { type: 'array' },
      },
    };

    const violations = findSchemaViolations(schema, {
      wake: ['herdr', 'claude-code', 'claude-code', 'herdr'],
      fine: ['a', 'b'],
      free: ['a', 'a'],
    });

    expect(violations).toEqual([
      { path: ['wake'], message: 'wake must not repeat "claude-code".' },
    ]);
  });

  it('reports every violation, not only the first', () => {
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['version'],
      properties: { version: { const: 1 }, daemon: portSchema },
    };

    const violations = findSchemaViolations(schema, { daemon: { port: 'x' }, extra: true });

    expect(violations.map((violation) => violation.message)).toEqual([
      'Missing key version.',
      'Unknown key extra: use version or daemon.',
      'daemon.port must be an integer.',
    ]);
  });

  it('finds a key missing that only the prototype of the table holds', () => {
    const schema = { type: 'object', required: ['toString'] };

    const violations = findSchemaViolations(schema, {});

    expect(violations).toEqual([{ path: ['toString'], message: 'Missing key toString.' }]);
  });

  it('checks no key that only the prototype of the table holds', () => {
    const schema = { type: 'object', properties: { valueOf: { type: 'string' } } };

    const violations = findSchemaViolations(schema, {});

    expect(violations).toEqual([]);
  });

  it.each([null, undefined])('says that %p is not a table', (value) => {
    const violations = findSchemaViolations({ type: 'object' }, value);

    expect(violations).toEqual([{ path: [], message: ' must be a table.' }]);
  });

  it('checks a bound only on a number', () => {
    const violations = findSchemaViolations({ minimum: 5, maximum: 2 }, '3');

    expect(violations).toEqual([]);
  });

  it('checks the minimum length only of a string', () => {
    const violations = findSchemaViolations({ minLength: 1 }, []);

    expect(violations).toEqual([]);
  });

  it('checks a string against no minimum length when the schema has none', () => {
    const violations = findSchemaViolations({ type: 'string' }, 'a');

    expect(violations).toEqual([]);
  });

  it('checks a pattern only on a string, and a string only against a pattern', () => {
    const numberValue = findSchemaViolations({ pattern: '^a', patternErrorMessage: 'is wrong' }, 5);
    const noPattern = findSchemaViolations({ type: 'string' }, 'a');

    expect([...numberValue, ...noPattern]).toEqual([]);
  });

  it('reads a pattern as a Unicode regular expression', () => {
    const schema = { pattern: '^\\p{L}+$', patternErrorMessage: 'is wrong' };

    const violations = findSchemaViolations(schema, 'ab');

    expect(violations).toEqual([]);
  });

  it('refuses an unknown keyword inside a negated schema', () => {
    const schema = { not: { frobnicate: true } };

    expect(() => findSchemaViolations(schema, 1)).toThrow('frobnicate');
  });

  it('ignores a bound, a minimum length and a pattern that are not of their type', () => {
    const bounds = findSchemaViolations({ minimum: '5', maximum: '1' }, 3);
    const length = findSchemaViolations({ minLength: '3' }, 'ab');
    const pattern = findSchemaViolations({ pattern: 5, patternErrorMessage: 'is wrong' }, 'a');

    expect([...bounds, ...length, ...pattern]).toEqual([]);
  });
});
