import { describe, expect, it, mock } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsAnnouncementService } from '@/messaging/application/NewsAnnouncementService';
import { ReplyToMessageUseCase } from '@/messaging/application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { ShowConversationUseCase } from '@/messaging/application/ShowConversationUseCase';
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
    showConversation: new ShowConversationUseCase(messageRepository, transaction),
  };
};

const handoverTo = (to: string, body = 'Build the parser.') => ({
  sender: 'coordinator',
  token: tokenOf('coordinator'),
  to: [to],
  kind: 'note',
  body,
});

describe('Showing a conversation to the operator', () => {
  it('shows every message of the conversation named by its first message, oldest first, with bodies', async () => {
    const { sendMessage, replyToMessage, showConversation } = createUseCases();
    const [handover] = await sendMessage.execute(handoverTo('builder-1'));
    const question = await replyToMessage.execute({
      replier: 'builder-1',
      token: tokenOf('builder-1'),
      message: handover.id,
      kind: 'question',
      body: 'Which parser?',
    });

    const shown = await showConversation.execute(handover.id);

    expect(shown).toEqual({
      conversation: handover.id,
      messages: [
        {
          id: handover.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: handover.id,
          sent_at: sentAt,
          state: 'acknowledged',
          body: 'Build the parser.',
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
          body: 'Which parser?',
        },
      ],
    });
  });

  it('shows the same conversation when named by a reply in it', async () => {
    const { sendMessage, replyToMessage, showConversation } = createUseCases();
    const [handover] = await sendMessage.execute(handoverTo('builder-1'));
    const question = await replyToMessage.execute({
      replier: 'builder-1',
      token: tokenOf('builder-1'),
      message: handover.id,
      kind: 'question',
      body: 'Which parser?',
    });
    const answer = await replyToMessage.execute({
      replier: 'coordinator',
      token: tokenOf('coordinator'),
      message: question.id,
      kind: 'answer',
      body: 'The fast one.',
    });

    const [byFirst, byReply] = await Promise.all([
      showConversation.execute(handover.id),
      showConversation.execute(answer.id),
    ]);

    expect(byReply).toEqual(byFirst);
    expect(byReply.messages.map((message) => message.id)).toEqual([
      handover.id,
      question.id,
      answer.id,
    ]);
  });

  it('leaves out another conversation between the same two agents', async () => {
    const { sendMessage, showConversation } = createUseCases();
    const [handover] = await sendMessage.execute(handoverTo('builder-1'));
    await sendMessage.execute(handoverTo('builder-1', 'Build the lexer.'));

    const shown = await showConversation.execute(handover.id);

    expect(shown.messages.map((message) => message.body)).toEqual(['Build the parser.']);
  });
  it('pages more than 100 messages with a cursor', async () => {
    const { sendMessage, replyToMessage, showConversation } = createUseCases();
    const [handover] = await sendMessage.execute(handoverTo('builder-1'));
    const replies = [];
    for (let count = 1; count <= 100; count += 1) {
      replies.push(
        await replyToMessage.execute({
          replier: 'builder-1',
          token: tokenOf('builder-1'),
          message: handover.id,
          kind: 'note',
          body: `Step ${count}.`,
        }),
      );
    }

    const firstPage = await showConversation.execute(handover.id);
    const nextPage = await showConversation.execute(handover.id, String(firstPage.next_cursor));

    expect(firstPage.messages).toHaveLength(100);
    expect(firstPage.next_cursor).toBe(replies[98]?.id);
    expect(nextPage).toEqual({
      conversation: handover.id,
      messages: [expect.objectContaining({ body: 'Step 100.' })],
    });
  });

  it('refuses a cursor from another conversation, one no message has, or one not shaped like a message id', async () => {
    const { sendMessage, showConversation } = createUseCases();
    const [handover] = await sendMessage.execute(handoverTo('builder-1'));
    const [other] = await sendMessage.execute(handoverTo('builder-1', 'Build the lexer.'));

    const refusals = await Promise.allSettled(
      [other.id, 'msg_0000000000000000000z', 'first'].map((cursor) =>
        showConversation.execute(handover.id, cursor),
      ),
    );

    expect(refusals).toMatchObject(
      Array.from({ length: 3 }, () => ({
        status: 'rejected',
        reason: {
          code: 'invalid_argument',
          message: invalidArgumentForm('cursor'),
          details: { argument: 'cursor' },
        },
      })),
    );
  });

  it('refuses an id no message has, and one not shaped like a message id, changing nothing', async () => {
    const { sendMessage, showConversation, messageRepository } = createUseCases();
    const [handover] = await sendMessage.execute(handoverTo('builder-1'));
    const unknown = 'msg_0000000000000000000z';

    const refusals = await Promise.allSettled([
      showConversation.execute(unknown),
      showConversation.execute('first'),
    ]);

    expect(refusals).toMatchObject([
      {
        status: 'rejected',
        reason: {
          code: 'message_unknown',
          message: `No message has the id ${unknown}.`,
          details: { id: unknown },
        },
      },
      { status: 'rejected', reason: { code: 'invalid_argument', details: { argument: 'id' } } },
    ]);
    const stored = await messageRepository.findById(MessageId.create(handover.id, 'id'));
    expect(stored.getOrThrow().toPrimitives().state).toBe('unread');
  });

  it('leaves the messages it shows unread', async () => {
    const { sendMessage, showConversation, messageRepository } = createUseCases();
    const [handover] = await sendMessage.execute(handoverTo('builder-1'));

    await showConversation.execute(handover.id);

    const stored = await messageRepository.findById(MessageId.create(handover.id, 'id'));
    expect(stored.getOrThrow().toPrimitives().state).toBe('unread');
  });
});
