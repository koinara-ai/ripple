import { describe, expect, it, mock, spyOn } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsService } from '@/messaging/application/NewsService';
import { ReadMessagesUseCase } from '@/messaging/application/ReadMessagesUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { tokenHashOf, tokenOf, tokenRefusal } from '@/messaging/tests/unit/testTokens';
import { sendOne } from './sendOne';

const sentAt = '2026-12-11T09:30:12.345Z';
const readAt = '2026-12-11T09:31:00.000Z';

const idsOf = (messages: { id: string }[]) => messages.map((message) => message.id);

const findStored = async (messageRepository: InMemoryMessageRepository, id: string) =>
  (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow();

const note = (sender: string, to: string, body = 'Build the parser.') => ({
  sender,
  token: tokenOf(sender),
  to,
  kind: 'note',
  body,
});

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const news = new NewsService(
    messageRepository,
    new QuietNewsSignal(),
    { notify: mock() },
    new FixedClock(new Date(readAt)),
  );
  return {
    messageRepository,
    transaction,
    sendMessage: new SendMessageUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
      news,
    ),
    readMessages: new ReadMessagesUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
      news,
    ),
  };
};

describe('Reading messages', () => {
  it('gives the reader its oldest unread messages with their content, now read', async () => {
    const { sendMessage, readMessages } = createUseCases();
    const first = await sendOne(sendMessage, note('coordinator', 'builder-1', 'Build the parser.'));
    const second = await sendOne(sendMessage, note('builder-2', 'builder-1', 'Lexer done.'));

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'));

    expect(result).toEqual({
      messages: [
        {
          id: first.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: first.id,
          sent_at: sentAt,
          state: 'read',
          body: 'Build the parser.',
        },
        {
          id: second.id,
          kind: 'note',
          from: 'builder-2',
          to: 'builder-1',
          conversation: second.id,
          sent_at: sentAt,
          state: 'read',
          body: 'Lexer done.',
        },
      ],
      unread_left: 0,
    });
  });

  it('marks the messages it gives read in the store, recording when', async () => {
    const { messageRepository, sendMessage, readMessages } = createUseCases();
    const sent = await sendOne(sendMessage, note('coordinator', 'builder-1'));

    await readMessages.execute('builder-1', tokenOf('builder-1'));

    const stored = await messageRepository.findById(MessageId.create(sent.id, 'id'));
    expect(stored.getOrThrow().toPrimitives()).toMatchObject({ state: 'read', readAt });
  });

  it('gives at most 10 unread messages, oldest first, counting the rest as unread left', async () => {
    const { sendMessage, readMessages } = createUseCases();
    const sent = [];
    for (let count = 0; count < 12; count += 1) {
      sent.push(await sendOne(sendMessage, note('coordinator', 'builder-1', `Step ${count + 1}.`)));
    }

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'));

    expect(idsOf(result.messages)).toEqual(idsOf(sent.slice(0, 10)));
    expect(result.unread_left).toBe(2);
    expect(result).not.toHaveProperty('not_returned');
  });

  it('stops before the message that would take the result past 50,000 characters', async () => {
    const { sendMessage, readMessages } = createUseCases();
    for (let count = 0; count < 10; count += 1) {
      await sendOne(sendMessage, note('coordinator', 'builder-1', 'x'.repeat(20_000)));
    }

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'));

    expect(JSON.stringify(result).length).toBeLessThanOrEqual(50_000);
    expect(result.messages).toHaveLength(2);
    expect(result.unread_left).toBe(8);
  });

  it('measures the budget on the result as JSON, where escaped characters count twice', async () => {
    const { sendMessage, readMessages } = createUseCases();
    for (let count = 0; count < 3; count += 1) {
      await sendOne(sendMessage, note('coordinator', 'builder-1', '"'.repeat(15_000)));
    }

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'));

    expect(JSON.stringify(result).length).toBeLessThanOrEqual(50_000);
    expect(result.messages).toHaveLength(1);
    expect(result.unread_left).toBe(2);
  });

  // A note from the coordinator to builder-1 takes 192 characters of result besides its body, its
  // comma included. Read's frame, with unread_left at 16 digits and 10 ids in not_returned, takes
  // 333 of the 50,000, which leaves 49,667. The result itself is 309 characters shorter: it has no
  // not_returned, unread_left is 0, each message is read once taken, and the last needs no comma.
  const notesOf = async (sendMessage: SendMessageUseCase, lengths: number[]) => {
    const ids: string[] = [];
    for (const [position, length] of lengths.entries()) {
      const body = String(position).repeat(length);
      ids.push((await sendOne(sendMessage, note('coordinator', 'builder-1', body))).id);
    }
    return ids;
  };

  it.each([
    ['without ids', false],
    ['with ids', true],
  ])('takes whole a batch that fills exactly the room the frame leaves, %s', async (_, named) => {
    const { sendMessage, readMessages } = createUseCases();
    const ids = await notesOf(sendMessage, [16_363, 16_364, 16_364]);

    const result = await readMessages.execute(
      'builder-1',
      tokenOf('builder-1'),
      named ? ids : undefined,
    );

    expect(JSON.stringify(result).length).toBe(49_691);
    expect(result.messages).toHaveLength(3);
  });

  it('leaves the last message out when the batch passes the room by one, counting it unread', async () => {
    const { sendMessage, readMessages } = createUseCases();
    await notesOf(sendMessage, [16_363, 16_364, 16_365]);

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'));

    expect(result.messages).toHaveLength(2);
    expect(result.unread_left).toBe(1);
  });

  it('leaves the last named message out when the batch passes the room by one, listing it', async () => {
    const { sendMessage, readMessages } = createUseCases();
    const ids = await notesOf(sendMessage, [16_363, 16_364, 16_365]);

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'), ids);

    expect(result.messages).toHaveLength(2);
    expect(result.not_returned).toEqual(ids.slice(2));
  });

  it('marks the batch read inside the transaction that checks the reader', async () => {
    const { messageRepository, transaction, sendMessage, readMessages } = createUseCases();
    await sendOne(sendMessage, note('coordinator', 'builder-1'));
    let unreadAtCommit = -1;
    spyOn(transaction, 'run').mockImplementationOnce(async (work) => {
      const result = await work();
      unreadAtCommit = await messageRepository.countUnreadMessages(AgentName.create('builder-1'));
      return result;
    });

    await readMessages.execute('builder-1', tokenOf('builder-1'));

    expect(unreadAtCommit).toBe(0);
  });

  it('finds no messages when the reader has none unread', async () => {
    const { sendMessage, readMessages } = createUseCases();
    await sendOne(sendMessage, note('builder-1', 'coordinator'));

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'));

    expect(result).toEqual({ messages: [], unread_left: 0 });
  });

  it('reads the messages named, in the order given, whoever of the two sent them', async () => {
    const { sendMessage, readMessages } = createUseCases();
    const received = await sendOne(sendMessage, note('coordinator', 'builder-1', 'Build it.'));
    const sent = await sendOne(sendMessage, note('builder-1', 'coordinator', 'Which parser?'));

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'), [
      sent.id,
      received.id,
    ]);

    expect(result).toEqual({
      messages: [
        expect.objectContaining({ id: sent.id, from: 'builder-1', body: 'Which parser?' }),
        expect.objectContaining({ id: received.id, from: 'coordinator', body: 'Build it.' }),
      ],
      unread_left: 0,
    });
  });

  it('marks read only the named messages sent to the reader, leaving the others as they were', async () => {
    const { messageRepository, sendMessage, readMessages } = createUseCases();
    const sent = await sendOne(sendMessage, note('builder-1', 'coordinator'));
    const handled = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const unread = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const handledMessage = await findStored(messageRepository, handled.id);
    handledMessage.acknowledgeBy(AgentName.create('builder-1'), new Date(sentAt));
    await messageRepository.save(handledMessage);
    const before = await Promise.all(
      [sent.id, handled.id].map(async (id) =>
        (await findStored(messageRepository, id)).toPrimitives(),
      ),
    );

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'), [
      sent.id,
      handled.id,
      unread.id,
    ]);

    expect(result.messages.map((message) => message.state)).toEqual([
      'unread',
      'acknowledged',
      'read',
    ]);
    const after = await Promise.all(
      [sent.id, handled.id].map(async (id) =>
        (await findStored(messageRepository, id)).toPrimitives(),
      ),
    );
    expect(after).toEqual(before);
  });

  it('lists in not_returned the named messages left out to stay within budget, still unread', async () => {
    const { messageRepository, sendMessage, readMessages } = createUseCases();
    const sent = [];
    for (let count = 0; count < 4; count += 1) {
      sent.push(await sendOne(sendMessage, note('coordinator', 'builder-1', 'x'.repeat(20_000))));
    }
    const named = idsOf(sent).reverse();

    const result = await readMessages.execute('builder-1', tokenOf('builder-1'), named);

    expect(JSON.stringify(result).length).toBeLessThanOrEqual(50_000);
    expect(idsOf(result.messages)).toEqual(named.slice(0, 2));
    expect(result.not_returned).toEqual(named.slice(2));
    expect(result.unread_left).toBe(2);
    const left = await Promise.all(
      named.slice(2).map(async (id) => (await findStored(messageRepository, id)).toPrimitives()),
    );
    expect(left.map((message) => message.state)).toEqual(['unread', 'unread']);
  });

  it('refuses the whole call when one id is not a message the reader sent or received, reading nothing', async () => {
    const { messageRepository, sendMessage, readMessages } = createUseCases();
    const mine = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const others = await sendOne(sendMessage, note('coordinator', 'builder-2'));
    const unknown = MessageId.generate().toPrimitives();

    const refusals = await Promise.all(
      [others.id, unknown].map((id) =>
        readMessages
          .execute('builder-1', tokenOf('builder-1'), [mine.id, id])
          .catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      {
        code: 'message_unknown',
        message: `${others.id} is not a message you sent or received.`,
        details: { id: others.id },
      },
      { code: 'message_unknown', details: { id: unknown } },
    ]);
    expect((await findStored(messageRepository, mine.id)).toPrimitives()).toMatchObject({
      state: 'unread',
    });
  });

  it('refuses ids that are none, too many, repeated or malformed, reading nothing', async () => {
    const { messageRepository, sendMessage, readMessages } = createUseCases();
    const mine = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const lists = [[], Array.from({ length: 11 }, () => mine.id), [mine.id, mine.id], ['first']];

    const refusals = await Promise.all(
      lists.map((ids) =>
        readMessages
          .execute('builder-1', tokenOf('builder-1'), ids)
          .catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject(
      lists.map(() => ({ code: 'invalid_argument', details: { argument: 'ids' } })),
    );
    expect((await findStored(messageRepository, mine.id)).toPrimitives()).toMatchObject({
      state: 'unread',
    });
  });
});

describe('Reading for an agent whose token is not the one the call came with', () => {
  it('refuses with token_invalid, with or without ids, and marks nothing read', async () => {
    const { messageRepository, sendMessage, readMessages } = createUseCases();
    const sent = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const staleToken = tokenOf('builder-2');

    const reads = await Promise.all(
      [
        readMessages.execute('builder-1', staleToken),
        readMessages.execute('builder-1', staleToken, [sent.id]),
      ].map((read) => read.catch((error: unknown) => error)),
    );

    expect(reads).toMatchObject([tokenRefusal, tokenRefusal]);
    expect((await findStored(messageRepository, sent.id)).toPrimitives()).toMatchObject({
      state: 'unread',
    });
  });
});
