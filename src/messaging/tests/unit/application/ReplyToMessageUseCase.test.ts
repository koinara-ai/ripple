import { describe, expect, it } from 'bun:test';
import { MessageLookupService } from '../../../application/MessageLookupService';
import { ReplyToMessageUseCase } from '../../../application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { Agent } from '../../../domain/entities/Agent';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { MessageId } from '../../../domain/value-objects/MessageId';
import { FixedClock } from '../../fakes/FixedClock';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';

const sentAt = '2026-12-11T09:30:12.345Z';
const repliedAt = '2026-12-11T09:35:00.000Z';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), `hash-${name}`),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  return {
    agentRepository,
    messageRepository,
    sendMessage: new SendMessageUseCase(
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
    ),
    replyToMessage: new ReplyToMessageUseCase(
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
      new FixedClock(new Date(repliedAt)),
    ),
  };
};

const findStored = async (messageRepository: InMemoryMessageRepository, id: string) =>
  (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives();

const fromCoordinator = {
  sender: 'coordinator',
  to: 'builder-1',
  kind: 'note',
  body: 'Build the parser.',
};

const fromBuilder = { replier: 'builder-1', kind: 'note', body: 'On it.' };

describe('Replying to a message', () => {
  it("stores the reply in its sender's inbox, in its conversation, and gives a receipt", async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendMessage.execute(fromCoordinator);

    const receipt = await replyToMessage.execute({
      replier: 'builder-1',
      message: handover.id,
      kind: 'question',
      body: 'Which parser?',
    });

    expect(receipt).toEqual({
      id: receipt.id,
      conversation: handover.id,
      to: 'coordinator',
      sent_at: repliedAt,
      replay: false,
    });
    expect(await findStored(messageRepository, receipt.id)).toEqual({
      id: receipt.id,
      kind: 'question',
      sender: 'builder-1',
      recipient: 'coordinator',
      conversation: handover.id,
      replyTo: handover.id,
      sentAt: repliedAt,
      state: 'unread',
      question: { state: 'pending' },
      body: 'Which parser?',
    });
  });

  it('acknowledges the message it replies to, in the same call', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendMessage.execute(fromCoordinator);

    await replyToMessage.execute({ ...fromBuilder, message: handover.id });

    expect(await findStored(messageRepository, handover.id)).toMatchObject({
      state: 'acknowledged',
      acknowledgedAt: repliedAt,
    });
  });
  it.todo('joins the conversation of the first message when it replies to a reply');
  it.todo('refuses a message the replier neither sent nor received, storing nothing');
  it.todo('refuses a reply to a message the replier sent, storing nothing');
  it.todo('refuses an answer to a message that is not a question, storing nothing');
  it.todo('refuses a reply to a removed agent, storing nothing and acknowledging nothing');
  it.todo(
    'refuses a kind, a body or a message id that breaks its rules, before judging the message',
  );
});
