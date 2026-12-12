import { describe, expect, it, mock } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { ListConversationMessagesUseCase } from '@/messaging/application/ListConversationMessagesUseCase';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsAnnouncementService } from '@/messaging/application/NewsAnnouncementService';
import { ReplyToMessageUseCase } from '@/messaging/application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { sendOne } from './sendOne';

const sentAt = '2026-12-11T09:30:12.345Z';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const messageLookup = new MessageLookupService(messageRepository);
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
      messageLookup,
      agentRepository,
      messageRepository,
      transaction,
      clock,
      newsAnnouncement,
    ),
    listConversationMessages: new ListConversationMessagesUseCase(
      messageLookup,
      messageRepository,
      transaction,
    ),
  };
};

const idsOf = (messages: { id: string }[]) => messages.map((message) => message.id);

const handoverTo = (to: string) => ({
  sender: 'coordinator',
  token: tokenOf('coordinator'),
  to,
  kind: 'note',
  body: 'Build the parser.',
});

describe('Listing the messages of a conversation', () => {
  it('lists its summaries oldest first, given any message in it, with the other agent', async () => {
    const { sendMessage, replyToMessage, listConversationMessages } = createUseCases();
    const handover = await sendOne(sendMessage, handoverTo('builder-1'));
    await sendOne(sendMessage, handoverTo('builder-1'));
    const question = await replyToMessage.execute({
      replier: 'builder-1',
      token: tokenOf('builder-1'),
      message: handover.id,
      kind: 'question',
      body: 'Which parser?',
    });

    const listed = await listConversationMessages.execute('builder-1', question.id);

    expect(listed).toEqual({
      conversation: handover.id,
      with: 'coordinator',
      messages: [
        {
          id: handover.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: handover.id,
          sent_at: sentAt,
          state: 'acknowledged',
        },
        {
          id: question.id,
          kind: 'question',
          from: 'builder-1',
          to: 'coordinator',
          conversation: handover.id,
          reply_to: handover.id,
          sent_at: sentAt,
          state: 'unread',
          question: { state: 'pending' },
        },
      ],
    });
  });

  it('pages 100 at a time, with the last summary as cursor', async () => {
    const { sendMessage, replyToMessage, listConversationMessages } = createUseCases();
    const handover = await sendOne(sendMessage, handoverTo('builder-1'));
    const replies = [];
    for (let count = 0; count < 100; count += 1) {
      replies.push(
        await replyToMessage.execute({
          replier: 'builder-1',
          token: tokenOf('builder-1'),
          message: handover.id,
          kind: 'note',
          body: `Step ${count + 1} done.`,
        }),
      );
    }
    const all = [handover.id, ...idsOf(replies)];

    const firstPage = await listConversationMessages.execute('coordinator', handover.id);
    const nextPage = await listConversationMessages.execute(
      'coordinator',
      handover.id,
      firstPage.next_cursor,
    );

    expect(idsOf(firstPage.messages)).toEqual(all.slice(0, 100));
    expect(firstPage.next_cursor).toBe(all[99]);
    expect(idsOf(nextPage.messages)).toEqual(all.slice(100));
    expect(nextPage).not.toHaveProperty('next_cursor');
  });

  it('refuses a conversation that is not a message the agent sent or received', async () => {
    const { sendMessage, listConversationMessages } = createUseCases();
    const others = await sendOne(sendMessage, handoverTo('builder-2'));

    const list = listConversationMessages.execute('builder-1', others.id);

    await expect(list).rejects.toMatchObject({
      code: 'message_unknown',
      message: `${others.id} is not a message you sent or received.`,
      details: { id: others.id },
    });
  });

  it('refuses a conversation or a cursor that is not shaped like a message id, naming it', async () => {
    const { sendMessage, listConversationMessages } = createUseCases();
    const handover = await sendOne(sendMessage, handoverTo('builder-1'));

    const refusals = await Promise.all([
      listConversationMessages.execute('builder-1', 'first').catch((error: unknown) => error),
      listConversationMessages
        .execute('builder-1', handover.id, 'page-2')
        .catch((error: unknown) => error),
    ]);

    expect(refusals).toMatchObject([
      { code: 'invalid_argument', details: { argument: 'conversation' } },
      { code: 'invalid_argument', details: { argument: 'cursor' } },
    ]);
  });

  it('refuses a cursor that is not a message the agent sent or received', async () => {
    const { sendMessage, listConversationMessages } = createUseCases();
    const handover = await sendOne(sendMessage, handoverTo('builder-1'));
    const others = await sendOne(sendMessage, handoverTo('builder-2'));

    const list = listConversationMessages.execute('builder-1', handover.id, others.id);

    await expect(list).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'cursor' },
    });
  });

  it('gives no cursor when the only page holds exactly 100', async () => {
    const { sendMessage, replyToMessage, listConversationMessages } = createUseCases();
    const handover = await sendOne(sendMessage, handoverTo('builder-1'));
    for (let count = 0; count < 99; count += 1) {
      await replyToMessage.execute({
        replier: 'builder-1',
        token: tokenOf('builder-1'),
        message: handover.id,
        kind: 'note',
        body: 'On it.',
      });
    }

    const listed = await listConversationMessages.execute('coordinator', handover.id);

    expect(listed.messages).toHaveLength(100);
    expect(listed).not.toHaveProperty('next_cursor');
  });
});
