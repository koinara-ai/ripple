import { describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  daemonEnvironment,
  listPages,
  pagesOf,
  servingPort,
  toolOutcomeOf,
} from '../ripple-daemon';

describe("The daemon's environment", () => {
  it("adds the launch's variables to the parent's", () => {
    expect(daemonEnvironment({ PATH: '/bin', RIPPLE_X: '1' }, { env: { HOME: '/h' } })).toEqual({
      PATH: '/bin',
      RIPPLE_X: '1',
      HOME: '/h',
    });
  });
  it("is the launch's whole environment when it gives one, with nothing of the parent's", () => {
    expect(
      daemonEnvironment({ PATH: '/bin', RIPPLE_X: '1' }, { environment: { HOME: '/h' } }),
    ).toEqual({ HOME: '/h' });
  });
});

describe('The outcome of a ripple tool call', () => {
  it('is the structured content of a call that succeeded', () => {
    const result = { content: [], structuredContent: { acknowledged: ['msg_1'] } };

    const outcome = toolOutcomeOf('acknowledge', result);

    expect(outcome).toEqual({ kind: 'done', content: { acknowledged: ['msg_1'] } });
  });
  it('is an empty content when a call that succeeded returned none', () => {
    const outcome = toolOutcomeOf('acknowledge', { isError: false, content: [] });

    expect(outcome).toEqual({ kind: 'done', content: {} });
  });
  it('is a refusal without a code when its text is not JSON', () => {
    const result = { isError: true, content: [{ type: 'text', text: 'Internal error' }] };

    const outcome = toolOutcomeOf('send', result);

    expect(outcome).toEqual({
      kind: 'refused',
      code: '',
      message: 'the ripple tool send refused: Internal error',
    });
  });
  it('is the refusal of a call the daemon refused, naming the tool, its code and its text', () => {
    const text = '{"error":{"code":"question_abandoned","message":"It was withdrawn."}}';
    const result = { isError: true, content: [{ type: 'text', text }] };

    const outcome = toolOutcomeOf('reply', result);

    expect(outcome).toEqual({
      kind: 'refused',
      code: 'question_abandoned',
      message: `the ripple tool reply refused: ${text}`,
    });
  });
});

describe('A listing over pages', () => {
  it('reads every page until no cursor is left', async () => {
    const pages: Record<string, Record<string, unknown>> = {
      first: { messages: [{ id: 'msg_1' }], next_cursor: 'second' },
      second: { messages: [{ id: 'msg_2' }], next_cursor: 'third' },
      third: { messages: [{ id: 'msg_3' }] },
    };
    const readPage = async (cursor?: string) => pages[cursor ?? 'first'] ?? {};

    const items = await listPages<{ id: string }>(readPage, 'messages');

    expect(items).toEqual([{ id: 'msg_1' }, { id: 'msg_2' }, { id: 'msg_3' }]);
  });
});

describe('The pages of a ripple tool', () => {
  it('are asked for with the cursor the previous page gave', async () => {
    const asked: Record<string, unknown>[] = [];
    const pages: Record<string, Record<string, unknown>> = {
      first: { messages: [{ id: 'msg_1' }], next_cursor: 'second' },
      second: { messages: [{ id: 'msg_2' }] },
    };
    const client = {
      callTool: async (call: { name: string; arguments: Record<string, unknown> }) => {
        asked.push(call.arguments);
        if (asked.length > Object.keys(pages).length) {
          throw new Error('asked for a page past the last one');
        }
        const cursor = typeof call.arguments.cursor === 'string' ? call.arguments.cursor : 'first';
        return { content: [], structuredContent: pages[cursor] ?? {} };
      },
    } as unknown as Client;

    const items = await listPages(
      pagesOf(client, 'conversations', { conversation: 'msg_0' }),
      'messages',
    );

    expect({ items, asked }).toEqual({
      items: [{ id: 'msg_1' }, { id: 'msg_2' }],
      asked: [{ conversation: 'msg_0' }, { conversation: 'msg_0', cursor: 'second' }],
    });
  });
});

const streamOf = (chunks: string[], { closes }: { closes: boolean }) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk));
      }
      if (closes) {
        controller.close();
      }
    },
  });

describe('The port a starting ripple serve serves on', () => {
  it('is read from its startup line, even when the line comes in pieces', async () => {
    const stderr = streamOf(['serving http://127.0.0.1:41', '23/mcp with data in /d\n'], {
      closes: false,
    });

    const serving = servingPort(stderr, 1_000);

    expect(await serving.port).toBe(4123);
  });
  it('is refused, with what it printed, when it ends before its startup line', async () => {
    const serving = servingPort(streamOf(['bad flag\n'], { closes: true }), 1_000);

    await expect(serving.port).rejects.toThrow(
      'ripple serve exited before it was ready:\nbad flag',
    );
  });
  it('is refused when its startup line does not come within the timeout', async () => {
    const serving = servingPort(streamOf(['starting\n'], { closes: false }), 20);

    await expect(serving.port).rejects.toThrow(
      'ripple serve was not ready within 20 ms:\nstarting',
    );
  });
});
