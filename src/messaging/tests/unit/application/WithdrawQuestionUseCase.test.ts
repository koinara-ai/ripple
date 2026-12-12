import { describe, expect, it, mock, spyOn } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsAnnouncementService } from '@/messaging/application/NewsAnnouncementService';
import { RemoveAgentUseCase } from '@/messaging/application/RemoveAgentUseCase';
import { ReplyToMessageUseCase } from '@/messaging/application/ReplyToMessageUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { WithdrawQuestionUseCase } from '@/messaging/application/WithdrawQuestionUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { tokenHashOf, tokenOf, tokenRefusal } from '@/messaging/tests/unit/testTokens';
import { sendOne } from './sendOne';

const sentAt = '2026-12-11T09:30:12.345Z';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const newsSignal = new QuietNewsSignal();
  const newsAnnouncement = new NewsAnnouncementService(newsSignal, { notify: mock() });
  const clock = new FixedClock(new Date(sentAt));
  const messageLookup = new MessageLookupService(messageRepository);
  return {
    messageRepository,
    transaction,
    newsSignal,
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
    withdrawQuestion: new WithdrawQuestionUseCase(
      new AgentLookupService(agentRepository),
      messageLookup,
      messageRepository,
      transaction,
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
  };
};

const storedOf = async (messageRepository: InMemoryMessageRepository, id: string) =>
  (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives();

const questionStateOf = async (messageRepository: InMemoryMessageRepository, id: string) =>
  (await storedOf(messageRepository, id)).question;

const questionFor = (to: string) => ({
  sender: 'coordinator',
  token: tokenOf('coordinator'),
  to,
  kind: 'question',
  body: 'Which parser?',
});

describe('Withdrawing a question', () => {
  it('abandons a pending question of its asker, giving its summary', async () => {
    const { messageRepository, sendMessage, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, questionFor('builder-1'));

    const withdrawn = await withdrawQuestion.execute(
      'coordinator',
      tokenOf('coordinator'),
      question.id,
    );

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
    expect(await questionStateOf(messageRepository, question.id)).toEqual({
      state: 'abandoned',
      cause: 'withdrawn',
    });
  });

  it('succeeds again on an abandoned question, changing nothing', async () => {
    const { messageRepository, sendMessage, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, questionFor('builder-1'));
    const first = await withdrawQuestion.execute(
      'coordinator',
      tokenOf('coordinator'),
      question.id,
    );

    const again = await withdrawQuestion.execute(
      'coordinator',
      tokenOf('coordinator'),
      question.id,
    );

    expect(again).toEqual(first);
    expect(await questionStateOf(messageRepository, question.id)).toEqual({
      state: 'abandoned',
      cause: 'withdrawn',
    });
  });

  it('refuses a message the asker neither sent nor received, or that does not exist', async () => {
    const { messageRepository, sendMessage, withdrawQuestion } = createUseCases();
    const others = await sendOne(sendMessage, {
      ...questionFor('builder-2'),
      sender: 'builder-1',
      token: tokenOf('builder-1'),
    });
    const unknown = MessageId.generate().toPrimitives();

    const refusals = await Promise.all(
      [others.id, unknown].map((id) =>
        withdrawQuestion
          .execute('coordinator', tokenOf('coordinator'), id)
          .catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      { code: 'message_unknown', details: { id: others.id } },
      { code: 'message_unknown', details: { id: unknown } },
    ]);
    expect(await questionStateOf(messageRepository, others.id)).toEqual({ state: 'pending' });
  });

  it('refuses a message that is not a question, changing nothing', async () => {
    const { messageRepository, sendMessage, withdrawQuestion } = createUseCases();
    const note = await sendOne(sendMessage, { ...questionFor('builder-1'), kind: 'note' });
    const before = await storedOf(messageRepository, note.id);

    const withdrawn = withdrawQuestion.execute('coordinator', tokenOf('coordinator'), note.id);

    await expect(withdrawn).rejects.toMatchObject({
      code: 'not_a_question',
      details: { id: note.id },
    });
    expect(await storedOf(messageRepository, note.id)).toEqual(before);
  });

  it('succeeds on a question a removal abandoned, keeping its cause', async () => {
    const { messageRepository, sendMessage, removeAgent, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, questionFor('builder-1'));
    await removeAgent.execute('builder-1');

    const withdrawn = await withdrawQuestion.execute(
      'coordinator',
      tokenOf('coordinator'),
      question.id,
    );

    const abandoned = { state: 'abandoned', cause: 'removed', removed: 'builder-1' } as const;
    expect(withdrawn.question).toEqual(abandoned);
    expect(await questionStateOf(messageRepository, question.id)).toEqual(abandoned);
  });

  it('refuses the agent the question was asked of, leaving it pending', async () => {
    const { messageRepository, sendMessage, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, questionFor('builder-1'));

    const withdrawn = withdrawQuestion.execute('builder-1', tokenOf('builder-1'), question.id);

    await expect(withdrawn).rejects.toMatchObject({
      code: 'not_sender',
      message: `${question.id} was asked by coordinator: only its asker can withdraw it. Answer it instead.`,
      details: { id: question.id },
    });
    expect(await questionStateOf(messageRepository, question.id)).toEqual({ state: 'pending' });
  });

  it('refuses an answered question, naming its answer and leaving it answered', async () => {
    const { messageRepository, sendMessage, replyToMessage, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, questionFor('builder-1'));
    const answer = await replyToMessage.execute({
      replier: 'builder-1',
      token: tokenOf('builder-1'),
      message: question.id,
      kind: 'answer',
      body: 'The fast one.',
    });

    const withdrawn = withdrawQuestion.execute('coordinator', tokenOf('coordinator'), question.id);

    await expect(withdrawn).rejects.toMatchObject({
      code: 'question_answered',
      details: { id: question.id, answer: answer.id },
    });
    expect(await questionStateOf(messageRepository, question.id)).toEqual({
      state: 'answered',
      answer: answer.id,
    });
  });

  it('refuses a question id that is not a message id', async () => {
    const { withdrawQuestion } = createUseCases();

    const withdrawn = withdrawQuestion.execute('coordinator', tokenOf('coordinator'), 'first');

    await expect(withdrawn).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'question' },
    });
  });

  it('announces the withdrawal to the agent it was asked of, once it is committed', async () => {
    const { transaction, newsSignal, sendMessage, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, questionFor('builder-1'));
    const events: string[] = [];
    spyOn(transaction, 'run').mockImplementation(async (work) => {
      const result = await work();
      events.push('commit');
      return result;
    });
    spyOn(newsSignal, 'raise').mockImplementation((agents) => {
      events.push(`raise ${agents.map((agent) => agent.value).join(', ')}`);
    });

    await withdrawQuestion.execute('coordinator', tokenOf('coordinator'), question.id);

    expect(events).toEqual(['commit', 'raise builder-1']);
  });

  it('announces nothing when refused, nor to the removed agent of a question its removal abandoned', async () => {
    const { newsSignal, sendMessage, withdrawQuestion, removeAgent } = createUseCases();
    const toRemoved = await sendOne(sendMessage, questionFor('builder-1'));
    const pending = await sendOne(sendMessage, questionFor('builder-2'));
    await removeAgent.execute('builder-1');
    const raise = spyOn(newsSignal, 'raise');

    await withdrawQuestion.execute('coordinator', tokenOf('coordinator'), toRemoved.id);
    await withdrawQuestion
      .execute('builder-2', tokenOf('builder-2'), pending.id)
      .catch(() => 'refused');

    expect(raise.mock.calls.flatMap(([agents]) => agents)).toEqual([]);
  });

  it('announces nothing when it withdraws again a question already withdrawn, which changes nothing', async () => {
    const { newsSignal, sendMessage, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, questionFor('builder-1'));
    await withdrawQuestion.execute('coordinator', tokenOf('coordinator'), question.id);
    const raise = spyOn(newsSignal, 'raise');

    await withdrawQuestion.execute('coordinator', tokenOf('coordinator'), question.id);

    expect(raise.mock.calls.flatMap(([agents]) => agents)).toEqual([]);
  });
});

describe('Withdrawing for an agent whose token is not the one the call came with', () => {
  it('refuses with token_invalid and leaves the question as it was', async () => {
    const { messageRepository, sendMessage, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, questionFor('builder-1'));
    const before = await storedOf(messageRepository, question.id);

    const withdrawn = withdrawQuestion.execute('coordinator', tokenOf('builder-1'), question.id);

    await expect(withdrawn).rejects.toMatchObject(tokenRefusal);
    expect(await storedOf(messageRepository, question.id)).toEqual(before);
  });
});
