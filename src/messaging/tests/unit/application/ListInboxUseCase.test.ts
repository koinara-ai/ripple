import { describe, expect, it, mock } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { ListInboxUseCase } from '@/messaging/application/ListInboxUseCase';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsService } from '@/messaging/application/NewsService';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { sendOne } from './sendOne';

const sentAt = '2026-12-11T09:30:12.345Z';

const note = (sender: string, to: string, body = 'Build the parser.') => ({
  sender,
  token: tokenOf(sender),
  to,
  kind: 'note',
  body,
});

const idsOf = (messages: { id: string }[]) => messages.map((message) => message.id);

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
    new FixedClock(new Date(sentAt)),
  );
  return {
    agentRepository,
    messageRepository,
    sendMessage: new SendMessageUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
      news,
    ),
    listInbox: new ListInboxUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
    ),
  };
};

describe('Listing an inbox', () => {
  it("lists the agent's open messages oldest first, without their content", async () => {
    const { sendMessage, listInbox } = createUseCases();
    const note = await sendOne(sendMessage, {
      sender: 'coordinator',
      token: tokenOf('coordinator'),
      to: 'builder-1',
      kind: 'note',
      body: 'Build the parser.',
    });
    const question = await sendOne(sendMessage, {
      sender: 'builder-2',
      token: tokenOf('builder-2'),
      to: 'builder-1',
      kind: 'question',
      body: 'Which parser?',
    });

    const inbox = await listInbox.execute('builder-1');

    expect(inbox).toEqual({
      messages: [
        {
          id: note.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: note.id,
          sent_at: sentAt,
          state: 'unread',
        },
        {
          id: question.id,
          kind: 'question',
          from: 'builder-2',
          to: 'builder-1',
          conversation: question.id,
          sent_at: sentAt,
          state: 'unread',
          question: { state: 'pending' },
        },
      ],
      open: 2,
    });
  });

  it('leaves out the messages the agent sent and those it acknowledged', async () => {
    const { messageRepository, sendMessage, listInbox } = createUseCases();
    await sendOne(sendMessage, note('builder-1', 'coordinator', 'sent by builder-1'));
    const handled = await sendOne(sendMessage, note('coordinator', 'builder-1', 'handled'));
    const stored = await messageRepository.findById(MessageId.create(handled.id, 'id'));
    await messageRepository.save(
      Message.fromPrimitives({ ...stored.getOrThrow().toPrimitives(), state: 'acknowledged' }),
    );
    const open = await sendOne(sendMessage, note('coordinator', 'builder-1', 'open'));

    const inbox = await listInbox.execute('builder-1');

    expect(inbox.messages.map((message) => message.id)).toEqual([open.id]);
    expect(inbox.open).toBe(1);
  });

  it('pages 100 at a time, with a cursor to the next page and the open count of all', async () => {
    const { sendMessage, listInbox } = createUseCases();
    const sent = [];
    for (let count = 0; count < 101; count += 1) {
      sent.push(await sendOne(sendMessage, note('coordinator', 'builder-1')));
    }

    const firstPage = await listInbox.execute('builder-1');
    const nextPage = await listInbox.execute('builder-1', firstPage.next_cursor);

    expect(idsOf(firstPage.messages)).toEqual(idsOf(sent.slice(0, 100)));
    expect(firstPage).toMatchObject({ open: 101, next_cursor: sent[99]?.id });
    expect(idsOf(nextPage.messages)).toEqual(idsOf(sent.slice(100)));
    expect(nextPage.open).toBe(101);
    expect(nextPage).not.toHaveProperty('next_cursor');
  });

  it('gives no cursor when the only page is exactly full', async () => {
    const { sendMessage, listInbox } = createUseCases();
    for (let count = 0; count < 100; count += 1) {
      await sendOne(sendMessage, note('coordinator', 'builder-1'));
    }

    const inbox = await listInbox.execute('builder-1');

    expect(inbox.messages).toHaveLength(100);
    expect(inbox).not.toHaveProperty('next_cursor');
  });

  it('changes nothing: listed messages stay unread', async () => {
    const { messageRepository, sendMessage, listInbox } = createUseCases();
    const sent = await sendOne(sendMessage, note('coordinator', 'builder-1'));

    await listInbox.execute('builder-1');

    const stored = await messageRepository.findById(MessageId.create(sent.id, 'id'));
    expect(stored.getOrThrow().toPrimitives()).toMatchObject({ state: 'unread' });
    expect(stored.getOrThrow().toPrimitives()).not.toHaveProperty('readAt');
  });

  it('refuses an agent that no one registered, well formed or not', async () => {
    const { listInbox } = createUseCases();

    const refusals = await Promise.all(
      ['nobody', 'Not-A-Name'].map((agent) =>
        listInbox.execute(agent).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([{ code: 'agent_unknown' }, { code: 'agent_unknown' }]);
  });

  it('refuses a cursor that is not shaped like a message id, naming the cursor', async () => {
    const { listInbox } = createUseCases();

    const list = listInbox.execute('builder-1', 'builder-2');

    await expect(list).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'cursor' },
    });
  });

  it('refuses a cursor that is not a message the agent sent or received', async () => {
    const { sendMessage, listInbox } = createUseCases();
    const others = await sendOne(sendMessage, note('coordinator', 'builder-2'));
    const unknown = MessageId.generate().toPrimitives();

    const refusals = await Promise.all(
      [others.id, unknown].map((cursor) =>
        listInbox.execute('builder-1', cursor).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      { code: 'invalid_argument', details: { argument: 'cursor' } },
      { code: 'invalid_argument', details: { argument: 'cursor' } },
    ]);
  });

  it('lists the open messages of a removed agent, which removal keeps', async () => {
    const { agentRepository, sendMessage, listInbox } = createUseCases();
    const kept = await sendOne(sendMessage, note('coordinator', 'builder-1'));
    const builder = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    builder.remove();
    await agentRepository.save(builder);

    const inbox = await listInbox.execute('builder-1');

    expect(idsOf(inbox.messages)).toEqual([kept.id]);
  });

  it('accepts as cursor a message the agent sent, listing what was committed after it', async () => {
    const { sendMessage, listInbox } = createUseCases();
    const sent = await sendOne(sendMessage, note('builder-1', 'coordinator'));
    const later = await sendOne(sendMessage, note('coordinator', 'builder-1'));

    const inbox = await listInbox.execute('builder-1', sent.id);

    expect(idsOf(inbox.messages)).toEqual([later.id]);
  });
});
