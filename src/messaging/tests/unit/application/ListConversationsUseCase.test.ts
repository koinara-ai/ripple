import { describe, expect, it } from 'bun:test';
import { AcknowledgeMessagesUseCase } from '../../../application/AcknowledgeMessagesUseCase';
import { ListConversationsUseCase } from '../../../application/ListConversationsUseCase';
import { MessageLookupService } from '../../../application/MessageLookupService';
import { ReplyToMessageUseCase } from '../../../application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { Agent } from '../../../domain/entities/Agent';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { FixedClock } from '../../fakes/FixedClock';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';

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
  const clock = new FixedClock(new Date(sentAt));
  return {
    sendMessage: new SendMessageUseCase(agentRepository, messageRepository, transaction, clock),
    replyToMessage: new ReplyToMessageUseCase(
      messageLookup,
      agentRepository,
      messageRepository,
      transaction,
      clock,
    ),
    acknowledgeMessages: new AcknowledgeMessagesUseCase(
      messageLookup,
      messageRepository,
      transaction,
      clock,
    ),
    listConversations: new ListConversationsUseCase(messageRepository, transaction),
  };
};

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
  it.todo('pages 50 at a time, with the latest message of the last conversation as cursor');
  it.todo('gives no cursor when the only page is exactly full');
  it.todo('refuses a cursor that is not a message the agent sent or received');
});
