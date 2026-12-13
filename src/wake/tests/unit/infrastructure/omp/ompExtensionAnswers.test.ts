import { describe, expect, it } from 'bun:test';
import {
  readName,
  readNews,
  rpcMessage,
  settingsFrom,
} from '@/wake/infrastructure/adapters/omp/ripple';

const json = 'application/json';
const events = 'text/event-stream';

// A tool result as the daemon's endpoint answers it, its structured answer as the text content.
const result = (text: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    result: { content: [{ type: 'text', text }], ...extra },
  });
const news = (answer: string) => result(answer);
const asEvent = (message: string) => `event: message\ndata: ${message}\n\n`;

describe('The news answer', () => {
  const valid: [string, string, unknown][] = [
    [
      'counts, unread only',
      '{"news":{"unread":2,"other":0},"replaced":false}',
      { kind: 'news', count: { unread: 2, other: 0 } },
    ],
    [
      'counts, other only',
      '{"news":{"unread":0,"other":1},"replaced":false}',
      { kind: 'news', count: { unread: 0, other: 1 } },
    ],
    [
      'the largest safe count',
      `{"news":{"unread":${Number.MAX_SAFE_INTEGER},"other":0},"replaced":false}`,
      { kind: 'news', count: { unread: Number.MAX_SAFE_INTEGER, other: 0 } },
    ],
    ['zero counts', '{"news":{"unread":0,"other":0},"replaced":false}', { kind: 'empty' }],
    ['a newer request took over', '{"news":null,"replaced":true}', { kind: 'replaced' }],
    ['a daemon stop', '{"news":null,"replaced":false}', { kind: 'stop' }],
    [
      'unknown extra fields',
      '{"news":{"unread":1,"other":0,"later":true},"replaced":false,"more":1}',
      { kind: 'news', count: { unread: 1, other: 0 } },
    ],
  ];
  for (const [name, answer, expected] of valid) {
    it(`reads ${name}`, () => {
      expect(readNews(json, news(answer))).toEqual(expected as never);
    });
  }

  it('reads the answer from one Server-Sent Event', () => {
    expect(readNews(events, asEvent(news('{"news":null,"replaced":true}')))).toEqual({
      kind: 'replaced',
    });
  });

  const unreadable: [string, string, string][] = [
    ['a negative count', json, news('{"news":{"unread":-1,"other":0},"replaced":false}')],
    ['a fraction', json, news('{"news":{"unread":1.5,"other":0},"replaced":false}')],
    ['NaN as text', json, news('{"news":{"unread":NaN,"other":0},"replaced":false}')],
    ['Infinity as text', json, news('{"news":{"unread":Infinity,"other":0},"replaced":false}')],
    ['an overflowing number', json, news('{"news":{"unread":1e400,"other":0},"replaced":false}')],
    [
      'a count past the largest safe integer',
      json,
      news(`{"news":{"unread":${Number.MAX_SAFE_INTEGER + 2},"other":0},"replaced":false}`),
    ],
    ['a count as a string', json, news('{"news":{"unread":"2","other":0},"replaced":false}')],
    ['a missing unread', json, news('{"news":{"other":1},"replaced":false}')],
    ['a missing other', json, news('{"news":{"unread":1},"replaced":false}')],
    ['news neither an object nor null', json, news('{"news":3,"replaced":false}')],
    ['news as a list', json, news('{"news":[1,0],"replaced":false}')],
    ['replaced not a boolean', json, news('{"news":null,"replaced":"true"}')],
    ['a missing replaced', json, news('{"news":null}')],
    ['replaced with counts', json, news('{"news":{"unread":1,"other":0},"replaced":true}')],
    ['text before the JSON', json, news('ok {"news":null,"replaced":true}')],
    ['text after the JSON', json, news('{"news":null,"replaced":true} ok')],
    ['two JSON values', json, news('{"news":null,"replaced":true}{"news":null,"replaced":true}')],
    ['an empty text', json, news('')],
    ['an empty body', json, ''],
    ['text around the message', json, `x${news('{"news":null,"replaced":true}')}`],
    [
      'a message that is not JSON-RPC 2.0',
      json,
      JSON.stringify({ id: 1, result: { content: [] } }),
    ],
    [
      'a result whose content is not text',
      json,
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'image', data: '' }] } }),
    ],
    [
      'a result with two contents',
      json,
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [
            { type: 'text', text: '{}' },
            { type: 'text', text: '{}' },
          ],
        },
      }),
    ],
    ['JSON null', json, 'null'],
    [
      'a message without jsonrpc around a valid result',
      json,
      JSON.stringify({
        id: 1,
        result: { content: [{ type: 'text', text: '{"news":null,"replaced":true}' }] },
      }),
    ],
    [
      'two contents, the first a valid answer',
      json,
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [
            { type: 'text', text: '{"news":null,"replaced":true}' },
            { type: 'text', text: '{}' },
          ],
        },
      }),
    ],
    [
      'a content of another type that carries a valid text',
      json,
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { content: [{ type: 'image', text: '{"news":null,"replaced":true}' }] },
      }),
    ],
    [
      'a text content whose text is not a string',
      json,
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { content: [{ type: 'text', text: ['{"news":null,"replaced":true}'] }] },
      }),
    ],
    [
      'a content that is no object',
      json,
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [null] } }),
    ],
    ['a result with no content', json, JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} })],
    [
      'two events',
      events,
      `${asEvent(news('{"news":null,"replaced":true}'))}${asEvent(news('{"news":null,"replaced":true}'))}`,
    ],
    [
      'an event of another type',
      events,
      `event: other\ndata: ${news('{"news":null,"replaced":true}')}\n\n`,
    ],
    ['an event with no data', events, 'event: message\n\n'],
  ];
  for (const [name, contentType, body] of unreadable) {
    it(`refuses ${name}`, () => {
      expect(readNews(contentType, body)).toEqual({ failure: 'unreadable' });
    });
  }

  const refusals: [string, string, string][] = [
    [
      'a JSON-RPC error with a known code',
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'daemon words', data: { code: 'token_invalid' } },
      }),
      'token_invalid',
    ],
    [
      'a JSON-RPC error with an unknown code',
      JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'daemon words' } }),
      'refused',
    ],
    [
      'a tool error wake_not_bound',
      result('{"error":{"code":"wake_not_bound","message":"daemon words"}}', { isError: true }),
      'wake_not_bound',
    ],
    [
      'a tool error token_missing, which the extension never meets',
      result('{"error":{"code":"token_missing","message":"x"}}', { isError: true }),
      'refused',
    ],
    [
      'a tool error with an unknown code',
      result('{"error":{"code":"<b>x</b>","message":"x"}}', { isError: true }),
      'refused',
    ],
    ['a tool error that is not JSON', result('daemon words', { isError: true }), 'refused'],
  ];
  for (const [name, body, failure] of refusals) {
    it(`keeps only the code of ${name}`, () => {
      expect(readNews(json, body)).toEqual({ failure } as never);
    });
  }
});

describe("The agents answer's own name", () => {
  it('reads a valid name', () => {
    expect(readName(json, result('{"you":"coordinator","agents":[]}'))).toBe('coordinator');
  });

  for (const you of ['', 'Coordinator', 'a b', 'a<b', 'a\nb', 'x'.repeat(33), 7, null]) {
    it(`refuses ${JSON.stringify(you)} as a name`, () => {
      expect(readName(json, result(JSON.stringify({ you })))).toEqual({ failure: 'name_invalid' });
    });
  }

  it('keeps only the code of a refusal', () => {
    const refused = JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32001, message: 'm', data: { code: 'token_invalid' } },
    });

    expect(readName(json, refused)).toEqual({ failure: 'token_invalid' });
  });
});

describe('The JSON-RPC message of a body', () => {
  it('ignores comment lines and a CRLF stream', () => {
    expect(rpcMessage(events, ': ping\r\nevent: message\r\ndata: {"a":1}\r\n\r\n')).toEqual({
      a: 1,
    });
  });

  it('reads a JSON body that came with no content type', () => {
    expect(rpcMessage(null, '{"a":1}')).toEqual({ a: 1 });
  });

  it('reads nothing from an empty event stream', () => {
    expect(rpcMessage(events, '')).toBeUndefined();
  });

  it('keeps the newline between the data lines of one event', () => {
    expect(rpcMessage(events, 'data: {"a":"x\ndata: y"}\n\n')).toBeUndefined();
  });

  it('splits events at a blank line of a plain newline stream', () => {
    expect(rpcMessage(events, 'data: {"a":\n\ndata: 1}\n\n')).toBeUndefined();
  });

  it('reads an event stream whose content type is in capitals', () => {
    expect(rpcMessage('Text/Event-Stream; charset=utf-8', 'data: {"a":1}\n\n')).toEqual({ a: 1 });
  });

  it('reads the message after a keep-alive comment event', () => {
    expect(rpcMessage(events, ': ping\n\nevent: message\ndata: {"a":1}\n\n')).toEqual({ a: 1 });
  });

  it('reads an event with no event line as a message', () => {
    expect(rpcMessage(events, 'data: {"a":1}\n\n')).toEqual({ a: 1 });
  });

  it('joins the data lines of one event with newlines', () => {
    expect(rpcMessage(events, 'event: message\ndata: {"a":\ndata: 1}\n\n')).toEqual({ a: 1 });
  });
});

describe("The session's address of the daemon", () => {
  const token = ['test', 'token'].join('-');
  const cases: [string, Record<string, string | undefined>, unknown][] = [
    ['a token and no port: 7475', { RIPPLE_TOKEN: token }, { token, port: 7475 }],
    ['an empty port: 7475', { RIPPLE_TOKEN: token, RIPPLE_PORT: '' }, { token, port: 7475 }],
    ['port 1', { RIPPLE_TOKEN: token, RIPPLE_PORT: '1' }, { token, port: 1 }],
    ['port 65535', { RIPPLE_TOKEN: token, RIPPLE_PORT: '65535' }, { token, port: 65535 }],
    ['port 0', { RIPPLE_TOKEN: token, RIPPLE_PORT: '0' }, 'port_invalid'],
    ['port 65536', { RIPPLE_TOKEN: token, RIPPLE_PORT: '65536' }, 'port_invalid'],
    ['a leading zero', { RIPPLE_TOKEN: token, RIPPLE_PORT: '080' }, 'port_invalid'],
    ['a trailing space', { RIPPLE_TOKEN: token, RIPPLE_PORT: '7475 ' }, 'port_invalid'],
    ['a fraction', { RIPPLE_TOKEN: token, RIPPLE_PORT: '74.5' }, 'port_invalid'],
    ['a word', { RIPPLE_TOKEN: token, RIPPLE_PORT: 'http' }, 'port_invalid'],
    ['no token', {}, 'token_unset'],
    ['an empty token', { RIPPLE_TOKEN: '' }, 'token_unset'],
    ['a token with a newline', { RIPPLE_TOKEN: `${token}\nx` }, 'token_unset'],
    ['a token with a space', { RIPPLE_TOKEN: `${token} x` }, 'token_unset'],
  ];
  for (const [name, given, expected] of cases) {
    it(`reads ${name}`, () => {
      expect(settingsFrom(given)).toEqual(expected as never);
    });
  }
});
