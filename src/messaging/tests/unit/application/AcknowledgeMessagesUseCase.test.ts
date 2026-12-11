import { describe, expect, it } from 'bun:test';
import { AcknowledgeMessagesUseCase } from '../../../application/AcknowledgeMessagesUseCase';
import { MessageLookupService } from '../../../application/MessageLookupService';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { Agent } from '../../../domain/entities/Agent';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { MessageId } from '../../../domain/value-objects/MessageId';
import { FixedClock } from '../../fakes/FixedClock';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';

const sentAt = '2026-12-11T09:30:12.345Z';
const acknowledgedAt = '2026-12-11T09:35:00.000Z';

const note = (sender: string, to: string) => ({ sender, to, kind: 'note', body: 'Build it.' });

const createUseCases = (now = acknowledgedAt) => {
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
    acknowledgeMessages: new AcknowledgeMessagesUseCase(
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
      new FixedClock(new Date(now)),
    ),
  };
};

const statesOf = async (messageRepository: InMemoryMessageRepository, ids: string[]) =>
  Promise.all(
    ids.map(async (id) =>
      (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives(),
    ),
  );

describe('Acknowledging messages', () => {
  it('acknowledges every message named, recording when, so it leaves the inbox', async () => {
    const { messageRepository, sendMessage, acknowledgeMessages } = createUseCases();
    const first = await sendMessage.execute(note('coordinator', 'builder-1'));
    const second = await sendMessage.execute(note('builder-2', 'builder-1'));

    await acknowledgeMessages.execute('builder-1', [first.id, second.id]);

    expect(await statesOf(messageRepository, [first.id, second.id])).toMatchObject([
      { state: 'acknowledged', acknowledgedAt },
      { state: 'acknowledged', acknowledgedAt },
    ]);
    expect(await messageRepository.countOpenMessages(AgentName.create('builder-1'))).toBe(0);
  });

  it.todo('succeeds again on an acknowledged message, keeping when it was first acknowledged');
  it.todo('refuses the whole call when one id is not a message the agent sent or received');
  it.todo('refuses the whole call when the agent sent one of the messages');
  it.todo('refuses ids that are none, more than 100, repeated or malformed');
});
