import { describe, expect, it } from 'bun:test';
import { ReadMessagesUseCase } from '../../../application/ReadMessagesUseCase';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { Agent } from '../../../domain/entities/Agent';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { FixedClock } from '../../fakes/FixedClock';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';

const sentAt = '2026-12-11T09:30:12.345Z';
const readAt = '2026-12-11T09:31:00.000Z';

const note = (sender: string, to: string, body = 'Build the parser.') => ({
  sender,
  to,
  kind: 'note',
  body,
});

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
    readMessages: new ReadMessagesUseCase(
      messageRepository,
      transaction,
      new FixedClock(new Date(readAt)),
    ),
  };
};

describe('Reading messages', () => {
  it("returns the reader's oldest unread messages with their content, now read", async () => {
    const { sendMessage, readMessages } = createUseCases();
    const first = await sendMessage.execute(note('coordinator', 'builder-1', 'Build the parser.'));
    const second = await sendMessage.execute(note('builder-2', 'builder-1', 'Lexer done.'));

    const result = await readMessages.execute('builder-1');

    expect(result).toEqual({
      messages: [
        {
          id: first.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: first.id,
          sent_at: sentAt,
          state: 'read',
          body: 'Build the parser.',
        },
        {
          id: second.id,
          kind: 'note',
          from: 'builder-2',
          to: 'builder-1',
          conversation: second.id,
          sent_at: sentAt,
          state: 'read',
          body: 'Lexer done.',
        },
      ],
      unread_left: 0,
    });
  });

  it.todo('marks the messages it returns read in the store, recording when');
  it.todo('returns at most 10 unread messages, counting the rest as unread left');
  it.todo('stops within 50,000 characters of result, but always returns at least one');
  it.todo('returns no messages when the reader has none unread');
  it.todo('returns the messages named, in the order given, whoever of the two sent them');
  it.todo('leaves the messages the reader sent, and those already handled, as they were');
  it.todo('lists in not_returned the named messages left out to stay within budget');
  it.todo('refuses the whole call when one id is not a message the reader sent or received');
  it.todo('refuses ids that are none, too many, repeated or malformed');
});
