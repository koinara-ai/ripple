import { describe, expect, it } from 'bun:test';
import { ListQuestionsUseCase } from '../../../application/ListQuestionsUseCase';
import { MessageLookupService } from '../../../application/MessageLookupService';
import { NewsAnnouncementService } from '../../../application/NewsAnnouncementService';
import { ReplyToMessageUseCase } from '../../../application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { WithdrawQuestionUseCase } from '../../../application/WithdrawQuestionUseCase';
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
  const transaction = new ImmediateTransaction();
  const newsAnnouncement = new NewsAnnouncementService(new QuietNewsSignal(), new SilentNotifier());
  const clock = new FixedClock(new Date(sentAt));
  const messageLookup = new MessageLookupService(messageRepository);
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
    withdrawQuestion: new WithdrawQuestionUseCase(
      messageLookup,
      messageRepository,
      transaction,
      newsAnnouncement,
    ),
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

  it('lists nothing for an agent with no pending question', async () => {
    const { sendMessage, listQuestions } = createUseCases();
    await sendMessage.execute(question('coordinator', 'builder-2'));

    const questions = await listQuestions.execute('builder-1');

    expect(questions).toEqual({ owed: [], asked: [] });
  });

  it('lists the 50 oldest of each, counting the rest', async () => {
    const { sendMessage, listQuestions } = createUseCases();
    const owed = [];
    for (let count = 0; count < 52; count += 1) {
      owed.push((await sendMessage.execute(question('coordinator', 'builder-1'))).id);
    }
    const asked = [];
    for (let count = 0; count < 51; count += 1) {
      asked.push((await sendMessage.execute(question('builder-1', 'builder-2'))).id);
    }

    const questions = await listQuestions.execute('builder-1');

    expect({
      owed: questions.owed.map((summary) => summary.id),
      asked: questions.asked.map((summary) => summary.id),
      owed_more: questions.owed_more,
      asked_more: questions.asked_more,
    }).toEqual({
      owed: owed.slice(0, 50),
      asked: asked.slice(0, 50),
      owed_more: 2,
      asked_more: 1,
    });
  });

  it('lists exactly 50 of each with nothing more to count', async () => {
    const { sendMessage, listQuestions } = createUseCases();
    for (let count = 0; count < 50; count += 1) {
      await sendMessage.execute(question('coordinator', 'builder-1'));
      await sendMessage.execute(question('builder-1', 'builder-2'));
    }

    const questions = await listQuestions.execute('builder-1');

    expect([questions.owed.length, questions.asked.length]).toEqual([50, 50]);
    expect(questions).not.toHaveProperty('owed_more');
    expect(questions).not.toHaveProperty('asked_more');
  });

  it('lists questions without reading them', async () => {
    const { sendMessage, listQuestions } = createUseCases();
    await sendMessage.execute(question('coordinator', 'builder-1'));

    await listQuestions.execute('builder-1');
    const listedAgain = await listQuestions.execute('builder-1');

    expect(listedAgain.owed).toMatchObject([{ state: 'unread' }]);
  });
});
