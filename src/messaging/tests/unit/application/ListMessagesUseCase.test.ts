import { describe, expect, it, mock } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { ListMessagesUseCase } from '@/messaging/application/ListMessagesUseCase';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsAnnouncementService } from '@/messaging/application/NewsAnnouncementService';
import { RemoveAgentUseCase } from '@/messaging/application/RemoveAgentUseCase';
import { ReplyToMessageUseCase } from '@/messaging/application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { invalidArgumentForm } from '@/messaging/tests/unit/domain/invalidArgumentForm';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const sentAt = '2026-12-11T09:30:12.345Z';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const newsAnnouncement = new NewsAnnouncementService(new QuietNewsSignal(), { notify: mock() });
  const clock = new FixedClock(new Date(sentAt));
  return {
    messageRepository,
    sendMessage: new SendMessageUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      clock,
      newsAnnouncement,
    ),
    replyToMessage: new ReplyToMessageUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      agentRepository,
      messageRepository,
      transaction,
      clock,
      newsAnnouncement,
    ),
    removeAgent: new RemoveAgentUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      new QuietNewsSignal(),
      newsAnnouncement,
    ),
    listMessages: new ListMessagesUseCase(messageRepository, transaction),
  };
};

const noteFrom = (sender: string, to: string, body: string) => ({
  sender,
  token: tokenOf(sender),
  to: [to],
  kind: 'note',
  body,
});

describe('Listing the messages for the operator', () => {
  it('lists nothing when no message was sent', async () => {
    const { listMessages } = createUseCases();

    const listed = await listMessages.execute();

    expect(listed).toEqual({ messages: [] });
  });

  it('lists the messages between every pair of agents in commit order, with their bodies', async () => {
    const { sendMessage, replyToMessage, listMessages } = createUseCases();
    const [handover] = await sendMessage.execute(noteFrom('coordinator', 'builder-1', 'Build it.'));
    const [between] = await sendMessage.execute(noteFrom('builder-1', 'builder-2', 'Help me.'));
    const reply = await replyToMessage.execute({
      replier: 'builder-1',
      token: tokenOf('builder-1'),
      message: handover.id,
      kind: 'result',
      body: 'Built.',
    });

    const listed = await listMessages.execute();

    expect(listed).toEqual({
      messages: [
        {
          id: handover.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: handover.id,
          sent_at: sentAt,
          state: 'acknowledged',
          body: 'Build it.',
        },
        {
          id: between.id,
          kind: 'note',
          from: 'builder-1',
          to: 'builder-2',
          conversation: between.id,
          sent_at: sentAt,
          state: 'unread',
          body: 'Help me.',
        },
        {
          id: reply.id,
          kind: 'result',
          from: 'builder-1',
          to: 'coordinator',
          conversation: handover.id,
          reply_to: handover.id,
          sent_at: sentAt,
          state: 'unread',
          body: 'Built.',
        },
      ],
    });
  });

  it('lists a page of 100 and a cursor that gives the rest', async () => {
    const { sendMessage, listMessages } = createUseCases();
    const sent = [];
    for (let count = 1; count <= 101; count += 1) {
      sent.push(
        (await sendMessage.execute(noteFrom('coordinator', 'builder-1', `Note ${count}.`)))[0],
      );
    }

    const firstPage = await listMessages.execute();
    const nextPage = await listMessages.execute(String(firstPage.next_cursor));

    expect(firstPage.messages.map((message) => message.id)).toEqual(
      sent.slice(0, 100).map((receipt) => receipt.id),
    );
    expect(firstPage.next_cursor).toBe(sent[99]?.id);
    expect(nextPage).toEqual({ messages: [expect.objectContaining({ body: 'Note 101.' })] });
  });

  it('lists nothing, and no cursor, after the newest message', async () => {
    const { sendMessage, listMessages } = createUseCases();
    await sendMessage.execute(noteFrom('coordinator', 'builder-1', 'Build it.'));
    const [newest] = await sendMessage.execute(noteFrom('builder-1', 'builder-2', 'Help me.'));

    const listed = await listMessages.execute(newest.id);

    expect(listed).toEqual({ messages: [] });
  });

  it('lists the messages of a removed agent', async () => {
    const { sendMessage, removeAgent, listMessages } = createUseCases();
    const [note] = await sendMessage.execute(noteFrom('builder-2', 'builder-1', 'Done here.'));
    await removeAgent.execute('builder-2');

    const listed = await listMessages.execute();

    expect(listed).toEqual({
      messages: [expect.objectContaining({ id: note.id, from: 'builder-2' })],
    });
  });

  it('lists the last 100 messages, the most it can be asked for', async () => {
    const { sendMessage, listMessages } = createUseCases();
    for (let count = 1; count <= 101; count += 1) {
      await sendMessage.execute(noteFrom('coordinator', 'builder-1', `Note ${count}.`));
    }

    const lastHundred = await listMessages.execute(undefined, 100);

    expect(lastHundred.messages.map((message) => message.body)).toEqual(
      Array.from({ length: 100 }, (_, index) => `Note ${index + 2}.`),
    );
    expect(lastHundred).not.toHaveProperty('next_cursor');
  });
  it('lists the last messages asked for, oldest first, without a cursor', async () => {
    const { sendMessage, listMessages } = createUseCases();
    for (const count of [1, 2, 3, 4, 5]) {
      await sendMessage.execute(noteFrom('coordinator', 'builder-1', `Note ${count}.`));
    }

    const lastThree = await listMessages.execute(undefined, 3);

    expect(lastThree).toEqual({
      messages: [
        expect.objectContaining({ body: 'Note 3.' }),
        expect.objectContaining({ body: 'Note 4.' }),
        expect.objectContaining({ body: 'Note 5.' }),
      ],
    });
  });

  it('lists every message when fewer were sent than the last asked for', async () => {
    const { sendMessage, listMessages } = createUseCases();
    for (const count of [1, 2]) {
      await sendMessage.execute(noteFrom('coordinator', 'builder-1', `Note ${count}.`));
    }

    const lastTen = await listMessages.execute(undefined, 10);

    expect(lastTen.messages.map((message) => message.body)).toEqual(['Note 1.', 'Note 2.']);
  });
  it('refuses a last that is not an integer from 1 to 100', async () => {
    const { listMessages } = createUseCases();

    const listings = [0, 101, 2.5, Number.NaN].map((last) => listMessages.execute(undefined, last));

    for (const listing of listings) {
      await expect(listing).rejects.toMatchObject({
        code: 'invalid_argument',
        message: invalidArgumentForm('last'),
        details: { argument: 'last' },
      });
    }
  });
  it('refuses a cursor that is not shaped like a message id, or that no message has', async () => {
    const { sendMessage, listMessages } = createUseCases();
    await sendMessage.execute(noteFrom('coordinator', 'builder-1', 'Build it.'));

    const listings = ['first', 'msg_0000000000000000000z'].map((cursor) =>
      listMessages.execute(cursor),
    );

    for (const listing of listings) {
      await expect(listing).rejects.toMatchObject({
        code: 'invalid_argument',
        message: invalidArgumentForm('cursor'),
        details: { argument: 'cursor' },
      });
    }
  });

  it('refuses a cursor given with last', async () => {
    const { sendMessage, listMessages } = createUseCases();
    const [note] = await sendMessage.execute(noteFrom('coordinator', 'builder-1', 'Build it.'));

    const listing = listMessages.execute(note.id, 10);

    await expect(listing).rejects.toMatchObject({
      code: 'invalid_argument',
      message: invalidArgumentForm('last'),
      details: { argument: 'last' },
    });
  });
  it('leaves an unread message unread', async () => {
    const { sendMessage, listMessages, messageRepository } = createUseCases();
    const [note] = await sendMessage.execute(noteFrom('coordinator', 'builder-1', 'Build it.'));

    await listMessages.execute();
    await listMessages.execute(undefined, 1);

    const stored = await messageRepository.findById(MessageId.create(note.id, 'id'));
    expect(stored.getOrThrow().toPrimitives().state).toBe('unread');
  });
});
