import { describe, expect, it, mock, spyOn } from 'bun:test';
import { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { AuthenticateAgentUseCase } from '@/messaging/application/AuthenticateAgentUseCase';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsAnnouncementService } from '@/messaging/application/NewsAnnouncementService';
import type { Notifier } from '@/messaging/application/ports/Notifier';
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
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { sendOne } from './sendOne';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository();
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const newsSignal = new QuietNewsSignal();
  const notify = mock();
  const notifier: Notifier = { notify };
  const newsAnnouncement = new NewsAnnouncementService(newsSignal, notifier);
  const clock = new FixedClock(new Date('2026-12-11T09:30:12.345Z'));
  const messageLookup = new MessageLookupService(messageRepository);
  const register = (name: string) =>
    agentRepository.save(Agent.register(AgentName.create(name), tokenHashOf(name)));
  return {
    register,
    agentRepository,
    messageRepository,
    transaction,
    newsSignal,
    notify,
    addAgent: new AddAgentUseCase(agentRepository, transaction),
    authenticateAgent: new AuthenticateAgentUseCase(agentRepository, transaction),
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
      newsSignal,
      newsAnnouncement,
    ),
  };
};

const question = (sender: string, to: string) => ({
  sender,
  token: tokenOf(sender),
  to,
  kind: 'question',
  body: 'Which parser?',
});

const questionStatesOf = (messageRepository: InMemoryMessageRepository, ids: string[]) =>
  Promise.all(
    ids.map(
      async (id) =>
        (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives()
          .question,
    ),
  );

describe('Removing an agent', () => {
  it('marks the agent removed and revokes its token at once', async () => {
    const { agentRepository, addAgent, authenticateAgent, removeAgent } = createUseCases();
    const token = await addAgent.execute('builder-1');

    const removal = await removeAgent.execute('builder-1');

    expect(removal).toEqual({ name: 'builder-1', abandoned: 0, already_removed: false });
    const stored = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    expect(stored.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
    await expect(authenticateAgent.execute(token)).rejects.toMatchObject({
      code: 'token_invalid',
    });
  });

  it('abandons every pending question the agent asked or was asked, recording its removal', async () => {
    const { messageRepository, register, sendMessage, removeAgent } = createUseCases();
    for (const name of ['coordinator', 'builder-1', 'builder-2']) {
      await register(name);
    }
    const asked = await sendOne(sendMessage, question('builder-1', 'coordinator'));
    const askedOf = await sendOne(sendMessage, question('coordinator', 'builder-1'));
    const fromOther = await sendOne(sendMessage, question('builder-2', 'builder-1'));

    const removal = await removeAgent.execute('builder-1');

    expect(removal).toEqual({ name: 'builder-1', abandoned: 3, already_removed: false });
    const abandoned = { state: 'abandoned', cause: 'removed', removed: 'builder-1' } as const;
    expect(await questionStatesOf(messageRepository, [asked.id, askedOf.id, fromOther.id])).toEqual(
      [abandoned, abandoned, abandoned],
    );
  });

  it('abandons the questions in the same transaction that removes the agent', async () => {
    const { transaction, register, sendMessage, removeAgent } = createUseCases();
    for (const name of ['coordinator', 'builder-1']) {
      await register(name);
    }
    await sendOne(sendMessage, question('coordinator', 'builder-1'));
    const run = spyOn(transaction, 'run');

    await removeAgent.execute('builder-1');

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('keeps the first removal recorded when the other agent is removed later', async () => {
    const { messageRepository, register, sendMessage, removeAgent } = createUseCases();
    for (const name of ['coordinator', 'builder-1']) {
      await register(name);
    }
    const asked = await sendOne(sendMessage, question('coordinator', 'builder-1'));
    await removeAgent.execute('builder-1');

    const removal = await removeAgent.execute('coordinator');

    expect(removal).toEqual({ name: 'coordinator', abandoned: 0, already_removed: false });
    expect(await questionStatesOf(messageRepository, [asked.id])).toEqual([
      { state: 'abandoned', cause: 'removed', removed: 'builder-1' },
    ]);
  });

  it('leaves settled questions and the questions of other agents as they were', async () => {
    const {
      messageRepository,
      register,
      sendMessage,
      replyToMessage,
      withdrawQuestion,
      removeAgent,
    } = createUseCases();
    for (const name of ['coordinator', 'builder-1', 'builder-2']) {
      await register(name);
    }
    const answered = await sendOne(sendMessage, question('coordinator', 'builder-1'));
    const answer = await replyToMessage.execute({
      replier: 'builder-1',
      token: tokenOf('builder-1'),
      message: answered.id,
      kind: 'answer',
      body: 'The fast one.',
    });
    const withdrawn = await sendOne(sendMessage, question('builder-1', 'coordinator'));
    await withdrawQuestion.execute('builder-1', tokenOf('builder-1'), withdrawn.id);
    const others = await sendOne(sendMessage, question('coordinator', 'builder-2'));

    const removal = await removeAgent.execute('builder-1');

    expect(removal).toEqual({ name: 'builder-1', abandoned: 0, already_removed: false });
    expect(
      await questionStatesOf(messageRepository, [answered.id, withdrawn.id, others.id]),
    ).toEqual([
      { state: 'answered', answer: answer.id },
      { state: 'abandoned', cause: 'withdrawn' },
      { state: 'pending' },
    ]);
  });

  it('succeeds again on a removed agent, saying so and changing nothing', async () => {
    const { agentRepository, addAgent, removeAgent } = createUseCases();
    await addAgent.execute('builder-1');
    await removeAgent.execute('builder-1');

    const removal = await removeAgent.execute('builder-1');

    expect(removal).toEqual({ name: 'builder-1', abandoned: 0, already_removed: true });
    const stored = (await agentRepository.findByName(AgentName.create('builder-1'))).getOrThrow();
    expect(stored.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
  });

  it('refuses a name that no agent has, well formed or not', async () => {
    const { agentRepository, removeAgent } = createUseCases();

    const refusals = await Promise.all(
      ['nobody', 'Not-A-Name'].map((name) =>
        removeAgent.execute(name).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([{ code: 'agent_unknown' }, { code: 'agent_unknown' }]);
    expect(await agentRepository.findAll()).toEqual([]);
  });

  it("announces each abandonment to its question's other agent and raises the removed agent's signal, once committed", async () => {
    const { transaction, newsSignal, register, sendMessage, removeAgent } = createUseCases();
    for (const name of ['coordinator', 'builder-1', 'builder-2']) {
      await register(name);
    }
    await sendOne(sendMessage, question('coordinator', 'builder-1'));
    await sendOne(sendMessage, question('builder-1', 'builder-2'));
    const events: string[] = [];
    spyOn(transaction, 'run').mockImplementation(async (work) => {
      const result = await work();
      events.push('commit');
      return result;
    });
    spyOn(newsSignal, 'raise').mockImplementation((agents) => {
      events.push(`raise ${agents.map((agent) => agent.value).join(', ')}`);
    });

    await removeAgent.execute('builder-1');

    expect(events).toEqual(['commit', 'raise coordinator, builder-2', 'raise builder-1']);
  });

  it('notifies the agents told of an abandonment, never the removed agent', async () => {
    const { notify, register, sendMessage, removeAgent } = createUseCases();
    for (const name of ['coordinator', 'builder-1']) {
      await register(name);
    }
    await sendOne(sendMessage, question('coordinator', 'builder-1'));
    notify.mockClear();

    await removeAgent.execute('builder-1');

    expect(notify.mock.calls).toEqual([[AgentName.create('coordinator')]]);
  });

  it('raises nothing when the agent was already removed', async () => {
    const { newsSignal, register, sendMessage, removeAgent } = createUseCases();
    for (const name of ['coordinator', 'builder-1']) {
      await register(name);
    }
    await sendOne(sendMessage, question('coordinator', 'builder-1'));
    await removeAgent.execute('builder-1');
    const raise = spyOn(newsSignal, 'raise');

    await removeAgent.execute('builder-1');

    expect(raise.mock.calls.flatMap(([agents]) => agents)).toEqual([]);
  });
});
