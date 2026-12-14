import { describe, expect, it } from 'bun:test';
import { logLineLimit, writeLogLine } from '@/shared/infrastructure/daemon/daemonLog';

// What one call of the daemon's log writer wrote into its sink, each line in a list of its own.
const written = (...parts: unknown[]) => {
  const lines: string[][] = [];
  writeLogLine((line) => lines.push([line]))(...parts);
  return lines;
};

describe("The daemon's log writer", () => {
  it('writes a line with no control character as it is', () => {
    expect(written('ripple: refused 401 /mcp token_invalid')).toEqual([
      ['ripple: refused 401 /mcp token_invalid'],
    ]);
  });

  it('joins its parts with a space, an error as its stack', () => {
    const error = new Error('broken');

    expect(written('ripple: a request failed:', error)).toEqual([
      [`ripple: a request failed: ${(error.stack ?? '').replaceAll('\n', '\\u000a')}`],
    ]);
  });

  it('writes the control, bidi and line-breaking characters of a peer as escapes, on one line', () => {
    const peer = ['a', 27, ']52;c;eA==', 7, 'b', 13, 'c', 10, 'd', 0x9b, 'e', 0x202e, 'f']
      .map((part) => (typeof part === 'number' ? String.fromCharCode(part) : part))
      .join('');

    expect(written('ripple: Herdr failed:', peer)).toEqual([
      ['ripple: Herdr failed: a\\u001b]52;c;eA==\\u0007b\\u000dc\\u000ad\\u009be\\u202ef'],
    ]);
  });

  it('cuts a line past its limit, after escaping, and says it did', () => {
    const exact = written('x'.repeat(logLineLimit));
    const over = written('x'.repeat(1024 * 1024));
    const escapedOver = written(String.fromCharCode(27).repeat(logLineLimit));

    expect(exact).toEqual([['x'.repeat(logLineLimit)]]);
    expect(over).toEqual([[`${'x'.repeat(logLineLimit)} [cut]`]]);
    expect(escapedOver[0]?.[0]).toHaveLength(logLineLimit + ' [cut]'.length);
  });

  it('never cuts inside a surrogate pair', () => {
    const emoji = String.fromCodePoint(0x1f600);

    const cut = written(`${'x'.repeat(logLineLimit - 1)}${emoji}`);

    expect(cut).toEqual([[`${'x'.repeat(logLineLimit - 1)} [cut]`]]);
  });

  it('adds the cause of an error, and writes any other value as Bun prints it', () => {
    const error = new Error('outer', { cause: new Error('inner') });

    const [withCause] = written('ripple: failed:', error);
    const [inspected] = written('ripple: got', { code: 7 });

    expect(withCause?.[0]).toContain(' cause: Error: inner');
    expect(inspected).toEqual([
      `ripple: got ${Bun.inspect({ code: 7 }).replaceAll('\n', '\\u000a')}`,
    ]);
  });

  it("adds an error's own fields, a cause that is no Error as Bun prints it, and ends at a cause seen before", () => {
    const withCode = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
    const first = new Error('first');
    const second = new Error('second', { cause: first });
    first.cause = second;

    const [fields] = written('ripple:', withCode);
    const [plainCause] = written('ripple:', new Error('outer', { cause: { status: 7 } }));
    const [cycle] = written('ripple:', first);

    expect(fields?.[0]).toContain(
      ` ${Bun.inspect({ code: 'ECONNREFUSED' }).replaceAll('\n', '\\u000a')}`,
    );
    expect(plainCause?.[0]).toContain(
      ` cause: ${Bun.inspect({ status: 7 }).replaceAll('\n', '\\u000a')}`,
    );
    expect(cycle?.[0]).toContain(' cause: Error: second');
    expect(cycle?.[0]).toEndWith(' cause: (seen above)');
  });

  it('writes an error with no stack as its name and message', () => {
    const error = new TypeError('no stack');
    Reflect.deleteProperty(error, 'stack');

    expect(written('ripple:', error)).toEqual([['ripple: TypeError: no stack']]);
  });
});
