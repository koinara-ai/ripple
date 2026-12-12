import { describe, expect, it, mock } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { NewsService } from '@/messaging/application/NewsService';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { SendToolHandler } from '@/messaging/infrastructure/mcp/SendToolHandler';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const sentAt = '2026-12-11T09:30:12.345Z';

const createHandler = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  return new SendToolHandler(
    new SendMessageUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      new ImmediateTransaction(),
      new FixedClock(new Date(sentAt)),
      new NewsService(
        messageRepository,
        new QuietNewsSignal(),
        { notify: mock() },
        new FixedClock(new Date(sentAt)),
      ),
    ),
  );
};

const note = { kind: 'note', body: 'Build the parser.' };

const coordinatorCall = { token: tokenOf('coordinator'), abort: new AbortController().signal };

const refusalOf = (result: Awaited<ReturnType<SendToolHandler['handle']>>) => {
  const [block] = result.content;
  return block?.type === 'text' ? JSON.parse(block.text).error : 'no text';
};

describe('The send tool', () => {
  it('advertises a body of at least one character whose limit is stated in UTF-16 code units, with no maxLength', () => {
    const inputSchema = Object(
      SendToolHandler.definition.inputSchema['~standard'].jsonSchema.input({
        target: 'draft-2020-12',
      }),
    );

    expect(inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
    expect(Object.keys(inputSchema.properties)).toEqual(['to', 'kind', 'body', 'idempotency_key']);
    expect(inputSchema.properties.body).toEqual({
      type: 'string',
      minLength: 1,
      description:
        'Plain text, at most 20000 UTF-16 code units (an emoji counts 2). Line breaks are line feeds.',
    });
  });

  it('answers a send to one name with its receipt, and a send to a list with one receipt each', async () => {
    const handler = createHandler();

    const [single, listed] = await Promise.all([
      handler.handle('coordinator', { ...note, to: 'builder-1' }, coordinatorCall),
      handler.handle('coordinator', { ...note, to: ['builder-2', 'builder-1'] }, coordinatorCall),
    ]);

    expect(single.structuredContent).toEqual({
      id: expect.any(String),
      conversation: expect.any(String),
      to: 'builder-1',
      sent_at: sentAt,
      replay: false,
    });
    expect(listed.structuredContent).toEqual({
      receipts: [
        expect.objectContaining({ to: 'builder-2', replay: false }),
        expect.objectContaining({ to: 'builder-1', replay: false }),
      ],
    });
  });

  it('answers a retried list send with the same receipts, marked as replays', async () => {
    const handler = createHandler();
    const keyed = { ...note, to: ['builder-1', 'builder-2'], idempotency_key: 'build-all' };
    const first = await handler.handle('coordinator', keyed, coordinatorCall);

    const again = await handler.handle('coordinator', keyed, coordinatorCall);

    const { receipts } = first.structuredContent as { receipts: Record<string, unknown>[] };
    expect(again.structuredContent).toEqual({
      receipts: receipts.map((receipt) => ({ ...receipt, replay: true })),
    });
  });

  it('replays a send to one name as a list of that name, and the reverse, in the form asked', async () => {
    const handler = createHandler();
    const single = await handler.handle(
      'coordinator',
      {
        ...note,
        to: 'builder-1',
        idempotency_key: 'one',
      },
      coordinatorCall,
    );
    const listed = await handler.handle(
      'coordinator',
      {
        ...note,
        to: ['builder-2'],
        idempotency_key: 'two',
      },
      coordinatorCall,
    );

    const [asList, asName] = await Promise.all([
      handler.handle(
        'coordinator',
        { ...note, to: ['builder-1'], idempotency_key: 'one' },
        coordinatorCall,
      ),
      handler.handle(
        'coordinator',
        { ...note, to: 'builder-2', idempotency_key: 'two' },
        coordinatorCall,
      ),
    ]);

    const { receipts } = listed.structuredContent as { receipts: Record<string, unknown>[] };
    expect(asList.structuredContent).toEqual({
      receipts: [{ ...(single.structuredContent as Record<string, unknown>), replay: true }],
    });
    expect(asName.structuredContent).toEqual({ ...receipts[0], replay: true });
  });

  it('refuses a to that is not a name or a list of 1 to 20 distinct names, naming to', async () => {
    const handler = createHandler();
    const tos = [
      ['builder-1', 7],
      [],
      Array.from({ length: 21 }, (_, position) => `builder-${position + 1}`),
      ['builder-1', 'builder-1'],
      { name: 'builder-1' },
    ];

    const results = await Promise.all(
      tos.map((to) => handler.handle('coordinator', { ...note, to }, coordinatorCall)),
    );

    expect(results.map((result) => result.isError)).toEqual([true, true, true, true, true]);
    expect(results.map(refusalOf)).toEqual([
      expect.objectContaining({ code: 'invalid_argument', argument: 'to' }),
      expect.objectContaining({ code: 'invalid_argument', argument: 'to' }),
      expect.objectContaining({ code: 'invalid_argument', argument: 'to' }),
      expect.objectContaining({
        code: 'invalid_argument',
        message: 'to names builder-1 more than once: name each agent once.',
        argument: 'to',
      }),
      expect.objectContaining({ code: 'invalid_argument', argument: 'to' }),
    ]);
  });
});
