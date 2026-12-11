import { describe, expect, it } from 'bun:test';
import { MessageLookupService } from '../../../application/MessageLookupService';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { WithdrawQuestionUseCase } from '../../../application/WithdrawQuestionUseCase';
import { Agent } from '../../../domain/entities/Agent';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { MessageId } from '../../../domain/value-objects/MessageId';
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
  const transaction = new ImmediateTransaction();
  return {
    messageRepository,
    sendMessage: new SendMessageUseCase(
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
    ),
    withdrawQuestion: new WithdrawQuestionUseCase(
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
    ),
  };
};

const questionFor = (to: string) => ({
  sender: 'coordinator',
  to,
  kind: 'question',
  body: 'Which parser?',
});

describe('Withdrawing a question', () => {
  it('abandons a pending question of its asker, giving its summary', async () => {
    const { messageRepository, sendMessage, withdrawQuestion } = createUseCases();
    const question = await sendMessage.execute(questionFor('builder-1'));

    const withdrawn = await withdrawQuestion.execute('coordinator', question.id);

    expect(withdrawn).toEqual({
      id: question.id,
      kind: 'question',
      from: 'coordinator',
      to: 'builder-1',
      conversation: question.id,
      sent_at: sentAt,
      state: 'unread',
      question: { state: 'abandoned', cause: 'withdrawn' },
    });
    const stored = await messageRepository.findById(MessageId.create(question.id, 'id'));
    expect(stored.getOrThrow().toPrimitives().question).toEqual({
      state: 'abandoned',
      cause: 'withdrawn',
    });
  });

  it.todo('succeeds again on an abandoned question, changing nothing');
  it.todo('refuses a message the asker neither sent nor received');
  it.todo('refuses a message that is not a question');
  it.todo('refuses the agent the question was asked of, leaving it pending');
  it.todo('refuses an answered question, naming its answer');
  it.todo('refuses a question id that is not a message id, before looking for it');
});
