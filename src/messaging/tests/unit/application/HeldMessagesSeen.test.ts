import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { leftUnchanged } from '@/messaging/tests/unit/domain/delivered';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const now = new Date('2026-12-13T10:10:00.000Z');

// The lead's question to the builder, held by a deliver hook, beside an earlier note that is not.
const heldQuestion = async () => {
  const agentRepository = new InMemoryAgentRepository(
    ['lead', 'builder'].map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
  );
  const messageRepository = new InMemoryMessageRepository();
  const ports = { agentRepository, messageRepository, clock: new FixedClock(now) };
  const holding = inMemoryUseCases({
    ...ports,
    hookSet: hookSetOf([
      { name: 'wait', on: 'deliver', kind: 'question', decide: 'hold', reason: 'Wait.' },
    ]),
  });
  const sendFromLead = (kind: string, body: string) =>
    holding.sendMessage.execute({
      sender: 'lead',
      token: tokenOf('lead'),
      to: ['builder'],
      kind,
      body,
    });
  const [note] = await sendFromLead('note', 'Start with the parser.');
  const [question] = await sendFromLead('question', 'Which parser holds the secret?');
  return { note: note.id, question: question.id, messageRepository, ...holding };
};

const stored = async (messageRepository: InMemoryMessageRepository, id: string) =>
  (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow();

const reject = async (messageRepository: InMemoryMessageRepository, id: string) => {
  const message = await stored(messageRepository, id);
  message.reject([]);
  await messageRepository.save(message);
};

const idsOf = (items: { id: string }[]) => items.map(({ id }) => id);

describe.each([
  ['held', async () => {}],
  ['rejected', reject],
])('A message %s for its recipient', (state, decide) => {
  it('is in none of its recipient listings', async () => {
    const { question, note, messageRepository, ...useCases } = await heldQuestion();
    await decide(messageRepository, question);

    const inbox = await useCases.listInbox.execute('builder');
    const news = await useCases.waitForNews.execute(
      { waiter: 'builder', token: tokenOf('builder'), timeoutSeconds: 0 },
      new AbortController().signal,
    );
    const conversations = await useCases.listConversations.execute('builder');
    const questions = await useCases.listQuestions.execute('builder');
    const found = await useCases.searchMessages.execute({ agent: 'builder', text: 'secret' });

    expect(idsOf(inbox.messages)).toEqual([note]);
    expect(idsOf(news.messages)).toEqual([note]);
    expect(conversations.conversations.map(({ conversation }) => conversation)).toEqual([note]);
    expect(questions.owed).toEqual([]);
    expect(found.messages).toEqual([]);
  });

  it('is unknown to its recipient by its id', async () => {
    const { question, messageRepository, ...useCases } = await heldQuestion();
    await decide(messageRepository, question);
    const unknown = { code: 'message_unknown' };

    const attempts = [
      () => useCases.readMessages.execute('builder', tokenOf('builder'), [question]),
      () => useCases.acknowledgeMessages.execute('builder', tokenOf('builder'), [question]),
      () =>
        useCases.replyToMessage.execute({
          replier: 'builder',
          token: tokenOf('builder'),
          message: question,
          kind: 'answer',
          body: 'The fast one.',
        }),
      () => useCases.listConversationMessages.execute('builder', question),
    ];

    const before = (await stored(messageRepository, question)).toPrimitives();
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toMatchObject(unknown);
    }
    expect((await stored(messageRepository, question)).toPrimitives()).toEqual(before);
  });

  it(`shows its sender the state ${state} in read, conversations and the questions it asked`, async () => {
    const { question, messageRepository, ...useCases } = await heldQuestion();
    await decide(messageRepository, question);

    const read = await useCases.readMessages.execute('lead', tokenOf('lead'), [question]);
    const conversation = await useCases.listConversationMessages.execute('lead', question);
    const asked = (await useCases.listQuestions.execute('lead')).asked;

    expect(read.messages.map((message) => message.state)).toEqual([state]);
    expect(conversation.messages.map((message) => message.state)).toEqual([state]);
    expect(idsOf(asked)).toEqual(state === 'held' ? [question] : []);
  });
});

describe('A released message', () => {
  it('is unread to its recipient, in its place by its number', async () => {
    const { question, note, messageRepository, sendMessage, listInbox } = await heldQuestion();
    const [later] = await sendMessage.execute({
      sender: 'lead',
      token: tokenOf('lead'),
      to: ['builder'],
      kind: 'note',
      body: 'Later.',
    });
    const message = await stored(messageRepository, question);
    message.release([], leftUnchanged);
    await messageRepository.save(message);

    const inbox = await listInbox.execute('builder');

    expect(idsOf(inbox.messages)).toEqual([note, question, later.id]);
    expect(inbox.messages.map((summary) => summary.state)).toEqual(['unread', 'unread', 'unread']);
  });
});

describe('A message a deliver hook rewrote and marked', () => {
  const rewritten = async () => {
    const { note, messageRepository, readMessages } = await heldQuestion();
    const message = await stored(messageRepository, note);
    await messageRepository.save(
      Message.fromPrimitives({
        ...message.toPrimitives(),
        trust: 'untrusted',
        body: '[data] Start with the parser.',
        senderBody: 'Start with the parser.',
      }),
    );
    return { note, readMessages };
  };

  it('reads to its sender as sent, with no trust mark', async () => {
    const { note, readMessages } = await rewritten();

    const { messages } = await readMessages.execute('lead', tokenOf('lead'), [note]);

    expect(messages).toEqual([expect.objectContaining({ body: 'Start with the parser.' })]);
    expect(messages[0]).not.toHaveProperty('trust');
  });

  it('reads to its recipient as delivered, the trust mark just before the body', async () => {
    const { note, readMessages } = await rewritten();

    const { messages } = await readMessages.execute('builder', tokenOf('builder'), [note]);

    const [message] = messages;
    expect(Object.keys(message ?? {}).slice(-2)).toEqual(['trust', 'body']);
    expect(message).toMatchObject({ trust: 'untrusted', body: '[data] Start with the parser.' });
  });
});
