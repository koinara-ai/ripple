import { describe, expect, it, mock } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsService } from '@/messaging/application/NewsService';
import { SearchMessagesUseCase } from '@/messaging/application/SearchMessagesUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const sentAt = '2026-12-11T09:30:12.345Z';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const news = new NewsService(
    messageRepository,
    new QuietNewsSignal(),
    { notify: mock() },
    new FixedClock(new Date(sentAt)),
  );
  return {
    agentRepository,
    messageRepository,
    sendMessage: new SendMessageUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
      news,
    ),
    searchMessages: new SearchMessagesUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      agentRepository,
      messageRepository,
      transaction,
    ),
  };
};

describe('Searching messages', () => {
  it("finds the agent's messages whose body holds the text, newest first, without their content", async () => {
    const { sendMessage, searchMessages } = createUseCases();
    const [note] = await sendMessage.execute({
      sender: 'coordinator',
      token: tokenOf('coordinator'),
      to: ['builder-1'],
      kind: 'note',
      body: 'Build the parser.',
    });
    await sendMessage.execute({
      sender: 'coordinator',
      token: tokenOf('coordinator'),
      to: ['builder-2'],
      kind: 'note',
      body: 'Build the parser too.',
    });
    const [question] = await sendMessage.execute({
      sender: 'builder-1',
      token: tokenOf('builder-1'),
      to: ['coordinator'],
      kind: 'question',
      body: 'Which PARSER?',
    });

    const found = await searchMessages.execute({ agent: 'builder-1', text: 'parser' });

    expect(found).toEqual({
      messages: [
        {
          id: question.id,
          kind: 'question',
          from: 'builder-1',
          to: 'coordinator',
          conversation: question.id,
          sent_at: sentAt,
          state: 'unread',
          question: { state: 'pending' },
        },
        {
          id: note.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: note.id,
          sent_at: sentAt,
          state: 'unread',
        },
      ],
    });
  });

  it('refuses a search with none of text, from and kind, naming text', async () => {
    const { searchMessages } = createUseCases();

    const searching = searchMessages.execute({ agent: 'builder-1' });

    await expect(searching).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'text' },
    });
  });

  it('refuses a search with no criterion before it looks the agent up', async () => {
    const { searchMessages } = createUseCases();

    const searching = searchMessages.execute({ agent: 'builder-9' });

    await expect(searching).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'text' },
    });
  });

  it('refuses a from that no agent has, naming from', async () => {
    const { searchMessages } = createUseCases();

    const refusals = await Promise.all(
      ['builder-9', 'Not A Name'].map((from) =>
        searchMessages.execute({ agent: 'builder-1', from }).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      {
        code: 'invalid_argument',
        details: { argument: 'from' },
        message:
          'No agent is named "builder-9". The agents tool and ripple agent list show the names.',
      },
      { code: 'invalid_argument', details: { argument: 'from' } },
    ]);
  });

  it("finds a removed agent's messages by from, and narrows by kind", async () => {
    const { agentRepository, sendMessage, searchMessages } = createUseCases();
    const [question] = await sendMessage.execute({
      sender: 'builder-2',
      token: tokenOf('builder-2'),
      to: ['builder-1'],
      kind: 'question',
      body: 'Which parser?',
    });
    await sendMessage.execute({
      sender: 'builder-2',
      token: tokenOf('builder-2'),
      to: ['builder-1'],
      kind: 'note',
      body: 'The parser is slow.',
    });
    const removed = (await agentRepository.findByName(AgentName.create('builder-2'))).getOrThrow();
    removed.remove();
    await agentRepository.save(removed);

    const found = await searchMessages.execute({
      agent: 'builder-1',
      from: 'builder-2',
      kind: 'question',
    });

    expect(found.messages.map((message) => message.id)).toEqual([question.id]);
  });

  it('finds 50 a page with next_cursor, and the last page without it', async () => {
    const { sendMessage, searchMessages } = createUseCases();
    const sent = [];
    for (let place = 1; place <= 51; place += 1) {
      const [receipt] = await sendMessage.execute({
        sender: 'coordinator',
        token: tokenOf('coordinator'),
        to: ['builder-1'],
        kind: 'note',
        body: `Parser step ${place}.`,
      });
      sent.push(receipt);
    }
    const newestFirst = sent.map((receipt) => receipt.id).toReversed();

    const firstPage = await searchMessages.execute({ agent: 'builder-1', text: 'parser' });
    const lastPage = await searchMessages.execute({
      agent: 'builder-1',
      text: 'parser',
      cursor: firstPage.next_cursor ?? '',
    });

    expect(firstPage.messages.map((message) => message.id)).toEqual(newestFirst.slice(0, 50));
    expect(firstPage.next_cursor).toBe(newestFirst[49] ?? '');
    expect(lastPage).toEqual({
      messages: [expect.objectContaining({ id: newestFirst[50] })],
    });
  });

  it("finds a send to several agents once per recipient in the sender's search", async () => {
    const { sendMessage, searchMessages } = createUseCases();
    const receipts = await sendMessage.execute({
      sender: 'coordinator',
      token: tokenOf('coordinator'),
      to: ['builder-1', 'builder-2'],
      kind: 'note',
      body: 'Build the parser.',
    });

    const found = await searchMessages.execute({ agent: 'coordinator', text: 'parser' });

    expect(found.messages.map((message) => [message.id, message.to])).toEqual(
      receipts.map((receipt) => [receipt.id, receipt.to]).toReversed(),
    );
  });

  it('finds exactly 50 matches on one page without next_cursor', async () => {
    const { sendMessage, searchMessages } = createUseCases();
    for (let place = 1; place <= 50; place += 1) {
      await sendMessage.execute({
        sender: 'coordinator',
        token: tokenOf('coordinator'),
        to: ['builder-1'],
        kind: 'note',
        body: `Parser step ${place}.`,
      });
    }

    const found = await searchMessages.execute({ agent: 'builder-1', text: 'parser' });

    expect(found.messages).toHaveLength(50);
    expect(found.next_cursor).toBeUndefined();
  });

  it('refuses a cursor that is not a message the agent sent or received', async () => {
    const { sendMessage, searchMessages } = createUseCases();
    const [others] = await sendMessage.execute({
      sender: 'coordinator',
      token: tokenOf('coordinator'),
      to: ['builder-2'],
      kind: 'note',
      body: 'Build the parser.',
    });

    const searching = searchMessages.execute({
      agent: 'builder-1',
      text: 'parser',
      cursor: others.id,
    });

    await expect(searching).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'cursor' },
    });
  });

  it('leaves a found unread message unread', async () => {
    const { sendMessage, searchMessages, messageRepository } = createUseCases();
    const [note] = await sendMessage.execute({
      sender: 'coordinator',
      token: tokenOf('coordinator'),
      to: ['builder-1'],
      kind: 'note',
      body: 'Build the parser.',
    });

    await searchMessages.execute({ agent: 'builder-1', text: 'parser' });

    const stored = await messageRepository.findById(MessageId.create(note.id, 'id'));
    expect(stored.getOrThrow().toPrimitives().state).toBe('unread');
  });

  it('refuses an agent name that no agent has, for the operator', async () => {
    const { searchMessages } = createUseCases();

    const searching = searchMessages.execute({ agent: 'builder-9', text: 'parser' });

    await expect(searching).rejects.toMatchObject({ code: 'agent_unknown' });
  });
});
