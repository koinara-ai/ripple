import { describe, expect, it } from 'bun:test';
import { ListInboxUseCase } from '../../../application/ListInboxUseCase';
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
  const transaction = new ImmediateTransaction();
  return {
    messageRepository,
    sendMessage: new SendMessageUseCase(
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
    ),
    listInbox: new ListInboxUseCase(agentRepository, messageRepository, transaction),
  };
};

describe('Listing an inbox', () => {
  it("lists the agent's open messages oldest first, without their content", async () => {
    const { sendMessage, listInbox } = createUseCases();
    const note = await sendMessage.execute({
      sender: 'coordinator',
      to: 'builder-1',
      kind: 'note',
      body: 'Build the parser.',
    });
    const question = await sendMessage.execute({
      sender: 'builder-2',
      to: 'builder-1',
      kind: 'question',
      body: 'Which parser?',
    });

    const inbox = await listInbox.execute('builder-1');

    expect(inbox).toEqual({
      messages: [
        {
          id: note.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: note.id,
          sent_at: sentAt,
          state: 'unread',
        },
        {
          id: question.id,
          kind: 'question',
          from: 'builder-2',
          to: 'builder-1',
          conversation: question.id,
          sent_at: sentAt,
          state: 'unread',
          question: { state: 'pending' },
        },
      ],
      open: 2,
    });
  });

  it.todo('leaves out the messages the agent sent and those it acknowledged');
  it.todo('pages 100 at a time, with a cursor to the next page and the open count of all');
  it.todo('changes nothing: listed messages stay unread');
  it('refuses an agent that no one registered, well formed or not', async () => {
    const { listInbox } = createUseCases();

    const refusals = await Promise.all(
      ['nobody', 'Not-A-Name'].map((agent) =>
        listInbox.execute(agent).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([{ code: 'agent_unknown' }, { code: 'agent_unknown' }]);
  });

  it.todo('refuses a cursor that is not shaped like a message id');
  it.todo('refuses a cursor that is not a message the agent sent or received');
});
