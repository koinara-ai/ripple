import { describe, expect, it } from 'bun:test';
import { AcknowledgeMessagesUseCase } from '../../../application/AcknowledgeMessagesUseCase';
import type { ConversationListDto } from '../../../application/ConversationListDto';
import { ListConversationsUseCase } from '../../../application/ListConversationsUseCase';
import { MessageLookupService } from '../../../application/MessageLookupService';
import { NewsAnnouncementService } from '../../../application/NewsAnnouncementService';
import { ReplyToMessageUseCase } from '../../../application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { Agent } from '../../../domain/entities/Agent';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { SilentNotifier } from '../../../infrastructure/adapters/SilentNotifier';
import { FixedClock } from '../../fakes/FixedClock';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';
import { QuietNewsSignal } from '../../fakes/QuietNewsSignal';

const sentAt = '2026-12-11T09:30:12.345Z';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), `hash-${name}`),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const messageLookup = new MessageLookupService(messageRepository);
  const transaction = new ImmediateTransaction();
  const newsAnnouncement = new NewsAnnouncementService(new QuietNewsSignal(), new SilentNotifier());
  const clock = new FixedClock(new Date(sentAt));
  return {
    sendMessage: new SendMessageUseCase(
      agentRepository,
      messageRepository,
      transaction,
      clock,
      newsAnnouncement,
    ),
    replyToMessage: new ReplyToMessageUseCase(
      messageLookup,
      agentRepository,
      messageRepository,
      transaction,
      clock,
      newsAnnouncement,
    ),
    acknowledgeMessages: new AcknowledgeMessagesUseCase(
      messageLookup,
      messageRepository,
      transaction,
      clock,
    ),
    listConversations: new ListConversationsUseCase(messageLookup, messageRepository, transaction),
  };
};

const idsOf = (messages: { id: string }[]) => messages.map((message) => message.id);

const conversationsOf = (listed: ConversationListDto) =>
  listed.conversations.map((entry) => entry.conversation);

const handoverTo = (to: string, body = 'Build the parser.') => ({
  sender: 'coordinator',
  to,
  kind: 'note',
  body,
});

describe('Listing conversations', () => {
  it("lists the agent's conversations, latest activity first, each with its outline", async () => {
    const { sendMessage, replyToMessage, listConversations } = createUseCases();
    const handover = await sendMessage.execute(handoverTo('builder-1'));
    const other = await sendMessage.execute(handoverTo('builder-2'));
    const question = await replyToMessage.execute({
      replier: 'builder-1',
      message: handover.id,
      kind: 'question',
      body: 'Which parser?',
    });
    const result = await replyToMessage.execute({
      replier: 'builder-2',
      message: other.id,
      kind: 'result',
      body: 'Done.',
    });

    const listed = await listConversations.execute('coordinator');

    expect(listed).toEqual({
      conversations: [
        {
          conversation: other.id,
          with: 'builder-2',
          first: { id: other.id, from: 'coordinator', kind: 'note', sent_at: sentAt },
          latest: { id: result.id, from: 'builder-2', kind: 'result', sent_at: sentAt },
          count: 2,
          open: 1,
          has_result: true,
        },
        {
          conversation: handover.id,
          with: 'builder-1',
          first: { id: handover.id, from: 'coordinator', kind: 'note', sent_at: sentAt },
          latest: { id: question.id, from: 'builder-1', kind: 'question', sent_at: sentAt },
          count: 2,
          open: 1,
          has_result: false,
        },
      ],
    });
  });

  it('counts as open only the messages sent to the agent that it has not acknowledged', async () => {
    const { sendMessage, replyToMessage, acknowledgeMessages, listConversations } =
      createUseCases();
    const handover = await sendMessage.execute(handoverTo('builder-1'));
    const reply = { replier: 'builder-1', message: handover.id, kind: 'note', body: 'On it.' };
    const handled = await replyToMessage.execute(reply);
    await replyToMessage.execute(reply);
    await acknowledgeMessages.execute('coordinator', [handled.id]);

    const [coordinator, builder] = [
      await listConversations.execute('coordinator'),
      await listConversations.execute('builder-1'),
    ];

    expect(coordinator.conversations).toMatchObject([{ count: 3, open: 1 }]);
    expect(builder.conversations).toMatchObject([{ with: 'coordinator', count: 3, open: 0 }]);
  });

  it('pages 50 at a time, with the latest message of the last conversation as cursor', async () => {
    const { sendMessage, listConversations } = createUseCases();
    const sent = [];
    for (let count = 0; count < 51; count += 1) {
      sent.push(await sendMessage.execute(handoverTo('builder-1')));
    }
    const newestFirst = idsOf(sent).reverse();

    const firstPage = await listConversations.execute('builder-1');
    const nextPage = await listConversations.execute('builder-1', firstPage.next_cursor);

    expect(conversationsOf(firstPage)).toEqual(newestFirst.slice(0, 50));
    expect(firstPage.next_cursor).toBe(newestFirst[49]);
    expect(conversationsOf(nextPage)).toEqual(newestFirst.slice(50));
    expect(nextPage).not.toHaveProperty('next_cursor');
  });

  it('pages from the latest message of the last conversation, skipping none', async () => {
    const { sendMessage, replyToMessage, listConversations } = createUseCases();
    const older = await sendMessage.execute(handoverTo('builder-1'));
    const kept = await sendMessage.execute(handoverTo('builder-1'));
    const reply = await replyToMessage.execute({
      replier: 'builder-1',
      message: older.id,
      kind: 'note',
      body: 'On it.',
    });
    for (let count = 0; count < 49; count += 1) {
      await sendMessage.execute(handoverTo('builder-1'));
    }

    const firstPage = await listConversations.execute('builder-1');
    const nextPage = await listConversations.execute('builder-1', firstPage.next_cursor);

    expect(conversationsOf(firstPage).at(-1)).toBe(older.id);
    expect(firstPage.next_cursor).toBe(reply.id);
    expect(conversationsOf(nextPage)).toEqual([kept.id]);
  });

  it('gives no cursor when the only page is exactly full', async () => {
    const { sendMessage, listConversations } = createUseCases();
    for (let count = 0; count < 50; count += 1) {
      await sendMessage.execute(handoverTo('builder-1'));
    }

    const listed = await listConversations.execute('builder-1');

    expect(listed.conversations).toHaveLength(50);
    expect(listed).not.toHaveProperty('next_cursor');
  });

  it('refuses a cursor that is not shaped like a message id, or not one the agent sent or received', async () => {
    const { sendMessage, listConversations } = createUseCases();
    const others = await sendMessage.execute(handoverTo('builder-2'));

    const refusals = await Promise.all(
      ['page-2', others.id].map((cursor) =>
        listConversations.execute('builder-1', cursor).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      { code: 'invalid_argument', details: { argument: 'cursor' } },
      { code: 'invalid_argument', details: { argument: 'cursor' } },
    ]);
  });

  it('lists no conversations for an agent that has none', async () => {
    const { sendMessage, listConversations } = createUseCases();
    await sendMessage.execute(handoverTo('builder-2'));

    const listed = await listConversations.execute('builder-1');

    expect(listed).toEqual({ conversations: [] });
  });
});
