import { describe, expect, it, mock } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { InMemoryRefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { leftUnchanged } from '@/messaging/tests/unit/domain/delivered';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { Maybe } from '@/shared/domain/Maybe';

const now = new Date('2026-12-13T10:10:00.000Z');

// The lead asks the builder a question before any hook exists; the replies then meet the hooks.
const askedWith = async (tables: HookTable[]) => {
  const agentRepository = new InMemoryAgentRepository(
    ['lead', 'builder'].map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
  );
  const messageRepository = new InMemoryMessageRepository();
  const refusalRepository = new InMemoryRefusalRepository();
  const notifier = { notify: mock(), forget: mock() };
  const ports = {
    agentRepository,
    messageRepository,
    refusalRepository,
    notifier,
    clock: new FixedClock(now),
  };
  const [question] = await inMemoryUseCases(ports).sendMessage.execute({
    sender: 'lead',
    token: tokenOf('lead'),
    to: ['builder'],
    kind: 'question',
    body: 'Which parser?',
  });
  notifier.notify.mockClear();
  return {
    question: question.id,
    messageRepository,
    refusalRepository,
    notifier,
    ...inMemoryUseCases({ ...ports, hookSet: hookSetOf(tables) }),
  };
};

const answer = (question: string, body = 'The fast one.') => ({
  replier: 'builder',
  token: tokenOf('builder'),
  message: question,
  kind: 'answer',
  body,
});

const stateOf = async (messageRepository: InMemoryMessageRepository, id: string) =>
  (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives();

const holdingAnswers = [
  { name: 'review', on: 'deliver', kind: 'answer', decide: 'hold', reason: 'Check it.' },
];

describe('Replying with hooks', () => {
  it('refuses a reply a hook refuses, leaving the question unread and pending, with one record', async () => {
    const { question, messageRepository, refusalRepository, replyToMessage, notifier } =
      await askedWith([
        { name: 'no', on: 'send', kind: 'answer', decide: 'refuse', reason: 'Not yet.' },
      ]);
    const stored = (await messageRepository.findMessages(Maybe.none(), 100)).length;

    const replied = replyToMessage.execute(answer(question));

    await expect(replied).rejects.toMatchObject({
      code: 'message_refused',
      details: { hook: 'no' },
    });
    expect(await stateOf(messageRepository, question)).toMatchObject({
      state: 'unread',
      question: { state: 'pending' },
    });
    expect(
      await refusalRepository.countBetween(
        AgentName.create('builder'),
        AgentName.create('lead'),
        now,
      ),
    ).toBe(1);
    expect((await messageRepository.findMessages(Maybe.none(), 100)).length).toBe(stored);
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('acknowledges the question with a held answer, which leaves it pending to its asker and owed no more', async () => {
    const { question, messageRepository, replyToMessage, listQuestions } =
      await askedWith(holdingAnswers);

    const receipt = await replyToMessage.execute(answer(question));

    expect(await stateOf(messageRepository, question)).toMatchObject({
      state: 'acknowledged',
      question: { state: 'pending' },
      heldAnswer: receipt.id,
    });
    expect((await listQuestions.execute('lead')).asked.map(({ id }) => id)).toEqual([question]);
    expect((await listQuestions.execute('builder')).owed).toEqual([]);
  });

  it('refuses a second answer while the first is held, with answer_held', async () => {
    const { question, replyToMessage, messageRepository } = await askedWith(holdingAnswers);
    const first = await replyToMessage.execute(answer(question));
    const before = await stateOf(messageRepository, question);
    const held = await stateOf(messageRepository, first.id);
    const stored = (await messageRepository.findMessages(Maybe.none(), 100)).length;

    const second = replyToMessage.execute(answer(question, 'The small one.'));

    await expect(second).rejects.toMatchObject({
      code: 'answer_held',
      details: { id: question, answer: first.id },
    });
    expect(await stateOf(messageRepository, question)).toEqual(before);
    expect(await stateOf(messageRepository, first.id)).toEqual(held);
    expect((await messageRepository.findMessages(Maybe.none(), 100)).length).toBe(stored);
  });

  it('refuses an answer to a question withdrawn while its answer is held as abandoned', async () => {
    const { question, replyToMessage, withdrawQuestion } = await askedWith(holdingAnswers);
    await replyToMessage.execute(answer(question));
    await withdrawQuestion.execute('lead', tokenOf('lead'), question);

    const second = replyToMessage.execute(answer(question, 'The small one.'));

    await expect(second).rejects.toMatchObject({ code: 'question_abandoned' });
  });

  it('refuses an answer to a question already answered as answered', async () => {
    const { question, replyToMessage } = await askedWith([]);
    await replyToMessage.execute(answer(question));

    const second = replyToMessage.execute(answer(question, 'The small one.'));

    await expect(second).rejects.toMatchObject({ code: 'question_answered' });
  });
});

describe('Replying to your own message a hook withholds', () => {
  const heldQuestion = async () => {
    const asked = await askedWith([
      { name: 'wait', on: 'deliver', kind: 'question', decide: 'hold', reason: 'Wait.' },
    ]);
    const [held] = await asked.sendMessage.execute({
      sender: 'lead',
      token: tokenOf('lead'),
      to: ['builder'],
      kind: 'question',
      body: 'Which secret parser?',
    });
    return { ...asked, held: held.id };
  };
  const replyOf = (message: string, kind: string) => ({
    replier: 'lead',
    token: tokenOf('lead'),
    message,
    kind,
    body: 'More on it.',
  });

  it.each(['note', 'question', 'answer'])(
    'refuses a %s to it while held, storing nothing',
    async (kind) => {
      const { held, replyToMessage, messageRepository } = await heldQuestion();
      const before = (await messageRepository.findMessages(Maybe.none(), 100)).length;

      const replied = replyToMessage.execute(replyOf(held, kind));

      await expect(replied).rejects.toMatchObject({
        code: 'message_withheld',
        details: { id: held, state: 'held' },
      });
      expect((await messageRepository.findMessages(Maybe.none(), 100)).length).toBe(before);
    },
  );

  it('refuses a reply to it once rejected, and takes one once released', async () => {
    const rejected = await heldQuestion();
    const message = (
      await rejected.messageRepository.findById(MessageId.create(rejected.held, 'id'))
    ).getOrThrow();
    message.reject([]);
    await rejected.messageRepository.save(message);
    const released = await heldQuestion();
    const other = (
      await released.messageRepository.findById(MessageId.create(released.held, 'id'))
    ).getOrThrow();
    other.release([], leftUnchanged);
    await released.messageRepository.save(other);

    const refused = rejected.replyToMessage.execute(replyOf(rejected.held, 'note'));
    const taken = await released.replyToMessage.execute(replyOf(released.held, 'note'));

    await expect(refused).rejects.toMatchObject({
      code: 'message_withheld',
      details: { id: rejected.held, state: 'rejected' },
    });
    expect(taken.replay).toBe(false);
  });

  it('never shows its recipient the held id, in wait, conversations or search', async () => {
    const { held, replyToMessage, waitForNews, listConversations, searchMessages } =
      await heldQuestion();
    await replyToMessage.execute(replyOf(held, 'note')).catch(() => undefined);

    const news = await waitForNews.execute(
      { waiter: 'builder', token: tokenOf('builder'), timeoutSeconds: 0 },
      new AbortController().signal,
    );
    const conversations = await listConversations.execute('builder');
    const found = await searchMessages.execute({ agent: 'builder', text: 'secret' });

    expect(JSON.stringify([news, conversations, found])).not.toContain(held);
  });
});
