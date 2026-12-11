import { describe, expect, it } from 'bun:test';
import { ListQuestionsUseCase } from '../../../application/ListQuestionsUseCase';
import { MessageLookupService } from '../../../application/MessageLookupService';
import { ReplyToMessageUseCase } from '../../../application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { WithdrawQuestionUseCase } from '../../../application/WithdrawQuestionUseCase';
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
  const transaction = new ImmediateTransaction();
  const clock = new FixedClock(new Date(sentAt));
  const messageLookup = new MessageLookupService(messageRepository);
  return {
    sendMessage: new SendMessageUseCase(agentRepository, messageRepository, transaction, clock),
    replyToMessage: new ReplyToMessageUseCase(
      messageLookup,
      agentRepository,
      messageRepository,
      transaction,
      clock,
    ),
    withdrawQuestion: new WithdrawQuestionUseCase(messageLookup, messageRepository, transaction),
    listQuestions: new ListQuestionsUseCase(messageRepository, transaction),
  };
};

const question = (sender: string, to: string, body = 'Which parser?') => ({
  sender,
  to,
  kind: 'question',
  body,
});

describe('Listing questions', () => {
  it('lists the pending questions the agent owes and those it asked, oldest first, as summaries', async () => {
    const { sendMessage, replyToMessage, withdrawQuestion, listQuestions } = createUseCases();
    const owed = await sendMessage.execute(question('coordinator', 'builder-1'));
    const asked = await sendMessage.execute(question('builder-1', 'coordinator'));
    const laterOwed = await sendMessage.execute(question('builder-2', 'builder-1'));
    const answered = await sendMessage.execute(question('coordinator', 'builder-1'));
    const withdrawn = await sendMessage.execute(question('builder-1', 'builder-2'));
    await sendMessage.execute({ ...question('coordinator', 'builder-1'), kind: 'note' });
    await sendMessage.execute(question('coordinator', 'builder-2'));
    await replyToMessage.execute({
      replier: 'builder-1',
      message: answered.id,
      kind: 'answer',
      body: 'The fast one.',
    });
    await withdrawQuestion.execute('builder-1', withdrawn.id);

    const questions = await listQuestions.execute('builder-1');

    const summaryOf = (id: string, from: string, to: string) => ({
      id,
      kind: 'question',
      from,
      to,
      conversation: id,
      sent_at: sentAt,
      state: 'unread',
      question: { state: 'pending' },
    });
    expect(questions).toEqual({
      owed: [
        summaryOf(owed.id, 'coordinator', 'builder-1'),
        summaryOf(laterOwed.id, 'builder-2', 'builder-1'),
      ],
      asked: [summaryOf(asked.id, 'builder-1', 'coordinator')],
    });
  });

  it.todo('lists nothing for an agent with no pending question');
  it.todo('lists at most 50 of each, counting the rest');
});
