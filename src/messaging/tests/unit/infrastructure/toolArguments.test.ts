import { describe, expect, it } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
import {
  readOptionalNumber,
  readOptionalText,
  readOptionalTextList,
  readText,
  readTextList,
  refuseUnknownArguments,
} from '../../../infrastructure/mcp/toolArguments';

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
});
