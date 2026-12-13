import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { refusalOf, successOf, textOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

describe('Waiting for news', () => {
  let daemon: RunningDaemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
  const connectPair = async (era: ProtocolEra, sender: string, waiter: string) => {
    const sending = await connectAgent(daemon, await register(sender), era);
    const waiting = await connectAgent(daemon, await register(waiter), era);
    return { sending, waiting };
  };
  const send = async (client: Client, to: string, kind: string, body: string) =>
    successOf(await client.callTool({ name: 'send', arguments: { to, kind, body } }));

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`returns the unread messages, now read, and the abandonments untold, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-news-sender`, `${era}-news-waiter`];
      const { sending, waiting } = await connectPair(era, coordinator, builder);
      const question = await send(sending, builder, 'question', 'Which parser?');
      await waiting.callTool({ name: 'read', arguments: {} });
      await sending.callTool({ name: 'withdraw', arguments: { question: question.id } });
      const note = await send(sending, builder, 'note', 'Build the lexer instead.');

      const news = successOf(
        await waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } }),
      );

      expect(news).toEqual({
        messages: [
          {
            id: note.id,
            kind: 'note',
            from: coordinator,
            to: builder,
            conversation: note.id,
            sent_at: note.sent_at,
            state: 'read',
            body: 'Build the lexer instead.',
          },
        ],
        abandoned: [
          {
            id: question.id,
            kind: 'question',
            from: coordinator,
            to: builder,
            conversation: question.id,
            sent_at: question.sent_at,
            state: 'read',
            question: { state: 'abandoned', cause: 'withdrawn' },
          },
        ],
        held: [],
        unread_left: 0,
      });
      expect(
        textOf(await waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } })),
      ).toBe('{"messages":[],"abandoned":[],"held":[],"unread_left":0}');
      await Promise.all([sending.close(), waiting.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`holds the call until a message arrives, and returns it at once, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-held-sender`, `${era}-held-waiter`];
      const { sending, waiting } = await connectPair(era, coordinator, builder);
      let isSettled = false;
      const waited = waiting
        .callTool({ name: 'wait', arguments: { timeout_seconds: 30 } })
        .finally(() => {
          isSettled = true;
        });
      await Bun.sleep(300);
      const settledBeforeSend = isSettled;
      const startedAt = performance.now();

      const note = await send(sending, builder, 'note', 'Build the parser.');

      const news = successOf(await waited);
      expect(settledBeforeSend).toBe(false);
      expect(performance.now() - startedAt).toBeLessThan(5_000);
      expect(news).toMatchObject({ messages: [{ id: note.id, state: 'read' }], unread_left: 0 });
      await Promise.all([sending.close(), waiting.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`wakes the agent asked when its question is withdrawn, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-withdraw-sender`, `${era}-withdraw-waiter`];
      const { sending, waiting } = await connectPair(era, coordinator, builder);
      const question = await send(sending, builder, 'question', 'Which parser?');
      await waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } });
      const waited = waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 30 } });
      await Bun.sleep(300);

      await sending.callTool({ name: 'withdraw', arguments: { question: question.id } });

      expect(successOf(await waited)).toMatchObject({
        messages: [],
        abandoned: [{ id: question.id, question: { state: 'abandoned', cause: 'withdrawn' } }],
      });
      await Promise.all([sending.close(), waiting.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`wakes the other agent of a question when the operator removes its agent, and ends the removed agent's wait, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-removal-asker`, `${era}-removal-removed`];
      const { sending: asking, waiting: removed } = await connectPair(era, coordinator, builder);
      const question = await send(asking, builder, 'question', 'Which parser?');
      await removed.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } });
      const askerWait = asking.callTool({ name: 'wait', arguments: { timeout_seconds: 30 } });
      const removedWait = removed.callTool({ name: 'wait', arguments: { timeout_seconds: 30 } });
      await Bun.sleep(300);

      await runRipple(['agent', 'remove', builder], operatorEnvironment(daemon));

      const [askerNews, removedEnd] = await Promise.all([askerWait, removedWait]);
      expect(successOf(askerNews)).toMatchObject({
        abandoned: [
          { id: question.id, question: { state: 'abandoned', cause: 'removed', removed: builder } },
        ],
      });
      expect(refusalOf(removedEnd)).toEqual({
        code: 'token_invalid',
        message:
          'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
      });
      await Promise.all([asking.close(), removed.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`ends a wait with token_invalid when the operator rotates its agent's token, in the ${era} protocol era`, async () => {
      const builder = `${era}-rotated-waiter`;
      const waiting = await connectAgent(daemon, await register(builder), era);
      const waited = waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 30 } });
      await Bun.sleep(300);

      await runRipple(['agent', 'rotate', builder], operatorEnvironment(daemon));

      expect(refusalOf(await waited)).toEqual({
        code: 'token_invalid',
        message:
          'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
      });
      await waiting.close();
    });
  }

  it('ends a wait its client cancels, taking nothing, in the modern protocol era', async () => {
    const [coordinator, builder] = ['cancel-sender', 'cancel-waiter'];
    const { sending, waiting } = await connectPair('modern', coordinator, builder);
    const cancel = new AbortController();
    const waited = waiting
      .callTool({ name: 'wait', arguments: { timeout_seconds: 30 } }, { signal: cancel.signal })
      .catch(() => 'cancelled');
    await Bun.sleep(300);

    cancel.abort();
    await waited;
    await Bun.sleep(300);
    const note = await send(sending, builder, 'note', 'After the cancel.');

    expect(await waited).toBe('cancelled');
    expect(successOf(await waiting.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
      messages: [{ id: note.id, state: 'unread' }],
    });
    await Promise.all([sending.close(), waiting.close()]);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`ends a wait whose client disconnects, taking nothing, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-gone-sender`, `${era}-gone-waiter`];
      const builderToken = await register(builder);
      const sending = await connectAgent(daemon, await register(coordinator), era);
      const leaving = await connectAgent(daemon, builderToken, era);
      const waited = leaving
        .callTool({ name: 'wait', arguments: { timeout_seconds: 30 } })
        .catch(() => 'disconnected');
      await Bun.sleep(300);

      await leaving.close();
      await waited;
      await Bun.sleep(300);
      const note = await send(sending, builder, 'note', 'After the disconnect.');

      const returning = await connectAgent(daemon, builderToken, era);
      expect(await waited).toBe('disconnected');
      expect(successOf(await returning.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: note.id, state: 'unread' }],
      });
      await Promise.all([sending.close(), returning.close()]);
    });
  }

  it('lets the first of two sessions of one agent take a message, while the other keeps waiting', async () => {
    const [coordinator, builder] = ['sessions-sender', 'sessions-waiter'];
    const builderToken = await register(builder);
    const sending = await connectAgent(daemon, await register(coordinator), 'modern');
    const sessions = await Promise.all(
      (['modern', 'legacy'] satisfies ProtocolEra[]).map((era) =>
        connectAgent(daemon, builderToken, era),
      ),
    );
    const waits = sessions.map((session) =>
      session.callTool({ name: 'wait', arguments: { timeout_seconds: 30 } }),
    );
    await Bun.sleep(300);

    const first = await send(sending, builder, 'note', 'First.');
    const firstTaken = await Promise.race(waits);
    const second = await send(sending, builder, 'note', 'Second.');
    const results = await Promise.all(waits);

    const taken = results.map((result) =>
      Array.from(Object(successOf(result)).messages, (message) => Object(message).id),
    );
    expect(Object(successOf(firstTaken)).messages).toHaveLength(1);
    expect(taken.toSorted()).toEqual([[first.id], [second.id]].toSorted());
    await Promise.all([sending.close(), ...sessions.map((session) => session.close())]);
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`acknowledges the notes it returns when asked to, and leaves the questions open, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-ack-sender`, `${era}-ack-waiter`];
      const { sending, waiting } = await connectPair(era, coordinator, builder);
      const note = await send(sending, builder, 'note', 'Build the parser.');
      const question = await send(sending, builder, 'question', 'Which lexer?');

      const news = successOf(
        await waiting.callTool({
          name: 'wait',
          arguments: { timeout_seconds: 0, acknowledge: true },
        }),
      );

      expect(news).toMatchObject({
        messages: [
          { id: note.id, state: 'acknowledged' },
          { id: question.id, state: 'read' },
        ],
      });
      expect(successOf(await waiting.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: question.id, state: 'read' }],
        open: 1,
      });
      await Promise.all([sending.close(), waiting.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`refuses a timeout outside 0 to 600 and an unknown argument, reading nothing, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-refused-sender`, `${era}-refused-waiter`];
      const { sending, waiting } = await connectPair(era, coordinator, builder);
      const note = await send(sending, builder, 'note', 'Build the parser.');

      const refusals = await Promise.all(
        [
          { timeout_seconds: 900 },
          { timeout_seconds: -1 },
          { timeout_seconds: 1.5 },
          { timeout_seconds: '50' },
          { timeout: 5 },
          { acknowledge: 'yes' },
          { acknowledge: 1 },
          { acknowledge: null },
        ].map(async (args) => refusalOf(await waiting.callTool({ name: 'wait', arguments: args }))),
      );

      const outOfRange = {
        code: 'invalid_argument',
        message: 'timeout_seconds must be an integer from 0 to 600.',
        argument: 'timeout_seconds',
      };
      expect(refusals).toEqual([
        outOfRange,
        outOfRange,
        outOfRange,
        { code: 'invalid_argument', message: expect.any(String), argument: 'timeout_seconds' },
        {
          code: 'invalid_argument',
          message: 'Unknown argument "timeout". This tool takes timeout_seconds, acknowledge.',
          argument: 'timeout',
        },
        ...Array.from({ length: 3 }, () => ({
          code: 'invalid_argument',
          message: 'acknowledge must be a boolean.',
          argument: 'acknowledge',
        })),
      ]);
      expect(successOf(await waiting.callTool({ name: 'inbox', arguments: {} }))).toMatchObject({
        messages: [{ id: note.id, state: 'unread' }],
      });
      await Promise.all([sending.close(), waiting.close()]);
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`advertises wait with its argument, its result and its hints, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, await register(`${era}-wait-listed`), era);

      const { tools } = await client.listTools();

      expect(tools.find((tool) => tool.name === 'wait')).toMatchObject({
        inputSchema: {
          type: 'object',
          properties: {
            timeout_seconds: { type: 'integer', minimum: 0, maximum: 600, default: 50 },
            acknowledge: { type: 'boolean', default: false, description: expect.any(String) },
          },
          additionalProperties: false,
        },
        outputSchema: {
          type: 'object',
          required: ['messages', 'abandoned', 'held', 'unread_left'],
        },
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      });
      expect(tools).toHaveLength(12);
      await client.close();
    });
  }

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`keeps a wait for ten messages of 20,000 characters and an abandonment within 50,000 characters, in the ${era} protocol era`, async () => {
      const [coordinator, builder] = [`${era}-budget-sender`, `${era}-budget-waiter`];
      const { sending, waiting } = await connectPair(era, coordinator, builder);
      const question = await send(sending, builder, 'question', 'Which parser?');
      await waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } });
      await sending.callTool({ name: 'withdraw', arguments: { question: question.id } });
      for (const letter of 'abcdefghij') {
        await send(sending, builder, 'note', letter.repeat(20_000));
      }

      const result = await waiting.callTool({ name: 'wait', arguments: { timeout_seconds: 0 } });

      const news = successOf(result);
      expect(textOf(result).length).toBeLessThanOrEqual(50_000);
      expect(news).toMatchObject({ abandoned: [{ id: question.id }], unread_left: 8 });
      expect(Array.from(Object(news).messages, (message) => Object(message).body[0])).toEqual([
        'a',
        'b',
      ]);
      await Promise.all([sending.close(), waiting.close()]);
    });
  }

  // The overview asks the client pinned to 2025-06-18 to run one full 50-second wait. It runs
  // beside a 2026-era one, so both outlive Bun's 10-second idle timeout and the suite pays once.
  it('runs a full wait of the default 50 seconds to the no-news result, in both protocol eras', async () => {
    const sessions = await Promise.all(
      (['modern', 'legacy'] satisfies ProtocolEra[]).map(async (era) =>
        connectAgent(daemon, await register(`${era}-full-waiter`), era),
      ),
    );
    const startedAt = performance.now();

    const results = await Promise.all(
      sessions.map((session) => session.callTool({ name: 'wait', arguments: {} })),
    );

    const elapsed = performance.now() - startedAt;
    expect(results.map(textOf)).toEqual([
      '{"messages":[],"abandoned":[],"held":[],"unread_left":0}',
      '{"messages":[],"abandoned":[],"held":[],"unread_left":0}',
    ]);
    // The daemon's timer can fire a millisecond early, so the floor allows 100 ms of timer jitter.
    expect(elapsed).toBeGreaterThanOrEqual(49_900);
    expect(elapsed).toBeLessThan(55_000);
    await Promise.all(sessions.map((session) => session.close()));
  }, 70_000);
});

describe('Stopping the daemon while agents wait', () => {
  it('ends every wait with the no-news result, in both protocol eras, and exits 0', async () => {
    const daemon = await startDaemon();
    const register = async (name: string) =>
      (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
    const sessions = [
      await connectAgent(daemon, await register('modern-stopped'), 'modern'),
      await connectAgent(daemon, await register('legacy-stopped'), 'legacy'),
    ];
    const waits = sessions.map((session) =>
      session.callTool({ name: 'wait', arguments: { timeout_seconds: 600 } }),
    );
    await Bun.sleep(300);

    const exitCode = await daemon.stop();

    const results = await Promise.all(waits);
    expect(results.map(textOf)).toEqual([
      '{"messages":[],"abandoned":[],"held":[],"unread_left":0}',
      '{"messages":[],"abandoned":[],"held":[],"unread_left":0}',
    ]);
    expect(exitCode).toBe(0);
    await removeDataDirectory(daemon.dataDirectory);
  });
});
