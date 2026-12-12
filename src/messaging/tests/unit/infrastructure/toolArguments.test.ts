import { describe, expect, it } from 'bun:test';
import {
  readOptionalBoolean,
  readOptionalNumber,
  readOptionalText,
  readOptionalTextList,
  readText,
  readTextList,
  readTextOrTextList,
  refuseUnknownArguments,
} from '@/messaging/infrastructure/mcp/toolArguments';
import { DomainError } from '@/shared/domain/DomainError';

const refusalOf = (read: () => unknown): Record<string, unknown> | string => {
  try {
    read();
    return 'accepted';
  } catch (error) {
    return error instanceof DomainError
      ? { code: error.code, message: error.message, ...error.details }
      : 'unknown';
  }
};

describe('Tool arguments', () => {
  it('refuse an unknown argument, naming it and the arguments the tool takes', () => {
    const args = { timeout: 5 };

    const refusal = refusalOf(() => refuseUnknownArguments(args, ['timeout_seconds']));

    expect(refusal).toEqual({
      code: 'invalid_argument',
      message: 'Unknown argument "timeout". This tool takes timeout_seconds.',
      argument: 'timeout',
    });
  });

  it('read a text argument, refusing one that is missing or not a string', () => {
    const args = { to: 'builder-1', body: 42 };

    const reads = [
      () => readText(args, 'to'),
      () => readText(args, 'kind'),
      () => readText(args, 'body'),
    ].map(refusalOf);

    expect(reads).toEqual([
      'accepted',
      { code: 'invalid_argument', message: 'kind is required.', argument: 'kind' },
      { code: 'invalid_argument', message: 'body must be a string.', argument: 'body' },
    ]);
  });

  it('read an optional text argument as absent when it is not given', () => {
    const args = { cursor: 'msg_7k2m9x4q8r1t5v3w6y0z', idempotency_key: 7 };

    const [cursor, missing] = [readOptionalText(args, 'cursor'), readOptionalText(args, 'other')];

    expect(cursor.getOrThrow()).toBe('msg_7k2m9x4q8r1t5v3w6y0z');
    expect(missing.isNone()).toBe(true);
    expect(refusalOf(() => readOptionalText(args, 'idempotency_key'))).toEqual({
      code: 'invalid_argument',
      message: 'idempotency_key must be a string.',
      argument: 'idempotency_key',
    });
  });

  it('read a list of texts, absent when not given, refusing one that is not a list of strings', () => {
    const args = {
      ids: ['msg_7k2m9x4q8r1t5v3w6y0z'],
      numbers: [1],
      text: 'msg_7k2m9x4q8r1t5v3w6y0z',
    };

    const [ids, missing, numbers, text] = [
      readOptionalTextList(args, 'ids'),
      readOptionalTextList(args, 'other'),
      refusalOf(() => readOptionalTextList(args, 'numbers')),
      refusalOf(() => readOptionalTextList(args, 'text')),
    ];

    expect(ids.getOrThrow()).toEqual(['msg_7k2m9x4q8r1t5v3w6y0z']);
    expect(missing.isNone()).toBe(true);
    expect([numbers, text]).toEqual([
      {
        code: 'invalid_argument',
        message: 'numbers must be an array of strings.',
        argument: 'numbers',
      },
      { code: 'invalid_argument', message: 'text must be an array of strings.', argument: 'text' },
    ]);
  });

  it('read a required list of texts, refusing one that is missing', () => {
    const args = { ids: ['msg_7k2m9x4q8r1t5v3w6y0z'] };

    const [ids, missing] = [
      readTextList(args, 'ids'),
      refusalOf(() => readTextList(args, 'other')),
    ];

    expect(ids).toEqual(['msg_7k2m9x4q8r1t5v3w6y0z']);
    expect(missing).toEqual({
      code: 'invalid_argument',
      message: 'other is required.',
      argument: 'other',
    });
  });

  it('read an optional number argument, refusing one that is not a number', () => {
    const args = { timeout_seconds: 30, cursor: '30' };

    const [given, missing] = [
      readOptionalNumber(args, 'timeout_seconds'),
      readOptionalNumber(args, 'other'),
    ];

    expect(given.getOrThrow()).toBe(30);
    expect(missing.isNone()).toBe(true);
    expect(refusalOf(() => readOptionalNumber(args, 'cursor'))).toEqual({
      code: 'invalid_argument',
      message: 'cursor must be a number.',
      argument: 'cursor',
    });
  });

  it('read an optional boolean argument, refusing a text, a number or null', () => {
    const args = { acknowledge: true, off: false, text: 'yes', number: 1, nothing: null };

    const [given, off, missing] = [
      readOptionalBoolean(args, 'acknowledge'),
      readOptionalBoolean(args, 'off'),
      readOptionalBoolean(args, 'other'),
    ];
    const refusals = ['text', 'number', 'nothing'].map((name) =>
      refusalOf(() => readOptionalBoolean(args, name)),
    );

    expect([given.getOrThrow(), off.getOrThrow(), missing.isNone()]).toEqual([true, false, true]);
    expect(refusals).toEqual(
      ['text', 'number', 'nothing'].map((name) => ({
        code: 'invalid_argument',
        message: `${name} must be a boolean.`,
        argument: name,
      })),
    );
  });

  it('read a text or a list of texts, refusing one that is missing or of another type', () => {
    const args = { name: 'builder-1', names: ['builder-1', 'builder-2'], mixed: ['builder-1', 3] };

    const reads = [
      () => readTextOrTextList(args, 'name'),
      () => readTextOrTextList(args, 'names'),
      () => readTextOrTextList(args, 'mixed'),
      () => readTextOrTextList({ to: 7 }, 'to'),
      () => readTextOrTextList(args, 'to'),
    ].map(refusalOf);
    const values = [readTextOrTextList(args, 'name'), readTextOrTextList(args, 'names')];

    const notTexts = {
      code: 'invalid_argument',
      message: 'must be a string or an array of strings.',
    };
    expect(values).toEqual(['builder-1', ['builder-1', 'builder-2']]);
    expect(reads).toEqual([
      'accepted',
      'accepted',
      { ...notTexts, message: `mixed ${notTexts.message}`, argument: 'mixed' },
      { ...notTexts, message: `to ${notTexts.message}`, argument: 'to' },
      { code: 'invalid_argument', message: 'to is required.', argument: 'to' },
    ]);
  });
});
