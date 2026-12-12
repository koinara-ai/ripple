import { describe, expect, it, mock, spyOn } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsAnnouncementService } from '@/messaging/application/NewsAnnouncementService';
import { RemoveAgentUseCase } from '@/messaging/application/RemoveAgentUseCase';
import { RotateAgentTokenUseCase } from '@/messaging/application/RotateAgentTokenUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { WaitForNewsUseCase } from '@/messaging/application/WaitForNewsUseCase';
import { WithdrawQuestionUseCase } from '@/messaging/application/WithdrawQuestionUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { InProcessNewsSignal } from '@/messaging/infrastructure/adapters/InProcessNewsSignal';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { sendOne } from './sendOne';

const now = new Date('2026-12-11T09:30:12.345Z');
const sentAt = '2026-12-11T09:30:12.345Z';

// The wait tests run on the real in-process news signal, which does no I/O (overview, How each
// part is tested). Its own clock says how much of a wait has passed when it subscribes.
const createUseCases = async (signalClock = new FixedClock(now)) => {
  const agentRepository = new InMemoryAgentRepository();
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const clock = new FixedClock(now);
  const newsSignal = new InProcessNewsSignal(signalClock);
  const newsAnnouncement = new NewsAnnouncementService(newsSignal, { notify: mock() });
  for (const name of ['coordinator', 'builder-1', 'builder-2']) {
    await agentRepository.save(Agent.register(AgentName.create(name), tokenHashOf(name)));
  }
  const tokens = {
    coordinator: tokenOf('coordinator'),
    builder: tokenOf('builder-1'),
    otherBuilder: tokenOf('builder-2'),
  };
  const agentLookup = new AgentLookupService(agentRepository);
  return {
    messageRepository,
    transaction,
    newsSignal,
    tokens,
    sendMessage: new SendMessageUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      clock,
      newsAnnouncement,
    ),
    withdrawQuestion: new WithdrawQuestionUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
      newsAnnouncement,
    ),
    rotateAgentToken: new RotateAgentTokenUseCase(
      agentLookup,
      agentRepository,
      transaction,
      newsSignal,
    ),
    removeAgent: new RemoveAgentUseCase(
      agentLookup,
      agentRepository,
      messageRepository,
      transaction,
      newsSignal,
      newsAnnouncement,
    ),
    waitForNews: new WaitForNewsUseCase(
      agentLookup,
      messageRepository,
      newsSignal,
      transaction,
      clock,
    ),
  };
};

const note = (body: string) => ({
  sender: 'coordinator',
  token: tokenOf('coordinator'),
  to: 'builder-1',
  kind: 'note',
  body,
});

const stillOpen = () => new AbortController().signal;

// Awaits an observable fact rather than a fixed delay (testing standards).
const waitFor = async (condition: () => boolean) => {
  while (!condition()) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const builderName = AgentName.create('builder-1');

const checkOf = (token: string) => ({ waiter: 'builder-1', token, timeoutSeconds: 0 });

describe('Waiting for news', () => {
  it('gives the waiter its unread messages with their content, now read, at once', async () => {
    const { tokens, sendMessage, waitForNews } = await createUseCases();
    const sent = await sendOne(sendMessage, note('Build the parser.'));

    const news = await waitForNews.execute(
      { waiter: 'builder-1', token: tokens.builder, timeoutSeconds: 50 },
      stillOpen(),
    );

    expect(news).toEqual({
      messages: [
        {
          id: sent.id,
          kind: 'note',
          from: 'coordinator',
          to: 'builder-1',
          conversation: sent.id,
          sent_at: sentAt,
          state: 'read',
          body: 'Build the parser.',
        },
      ],
      abandoned: [],
      unread_left: 0,
    });
  });

  it('answers no news at once when the timeout is 0 and there is none', async () => {
    const { newsSignal, tokens, waitForNews } = await createUseCases();

    const news = await waitForNews.execute(checkOf(tokens.builder), stillOpen());

    expect(news).toEqual({ messages: [], abandoned: [], unread_left: 0 });
    expect(newsSignal.isWaiting(builderName)).toBe(false);
  });

  it('never acknowledges: the messages it returns stay open in the inbox', async () => {
    const { messageRepository, tokens, sendMessage, waitForNews } = await createUseCases();
    await sendOne(sendMessage, note('Build the parser.'));

    await waitForNews.execute(checkOf(tokens.builder), stillOpen());

    expect(await messageRepository.countOpenMessages(builderName)).toBe(1);
  });

  it('tells the waiter of the abandonments it did not cause, once, marking them told', async () => {
    const { messageRepository, tokens, sendMessage, withdrawQuestion, waitForNews } =
      await createUseCases();
    const question = await sendOne(sendMessage, { ...note('Which parser?'), kind: 'question' });
    await waitForNews.execute(checkOf(tokens.builder), stillOpen());
    await withdrawQuestion.execute('coordinator', tokenOf('coordinator'), question.id);

    const [news, again] = [
      await waitForNews.execute(checkOf(tokens.builder), stillOpen()),
      await waitForNews.execute(checkOf(tokens.builder), stillOpen()),
    ];

    expect(news).toEqual({
      messages: [],
      abandoned: [
        {
          id: question.id,
          kind: 'question',
          from: 'coordinator',
          to: 'builder-1',
          conversation: question.id,
          sent_at: sentAt,
          state: 'read',
          question: { state: 'abandoned', cause: 'withdrawn' },
        },
      ],
      unread_left: 0,
    });
    expect(again).toEqual({ messages: [], abandoned: [], unread_left: 0 });
    const stored = await messageRepository.findById(MessageId.create(question.id, 'id'));
    expect(stored.getOrThrow().toPrimitives().abandonmentToldAt).toBe(sentAt);
  });

  it('returns the batch of read without ids, at most 10, counting the unread messages left', async () => {
    const { tokens, sendMessage, waitForNews } = await createUseCases();
    for (const count of Array.from({ length: 12 }, (_, position) => position + 1)) {
      await sendOne(sendMessage, note(`Step ${count}.`));
    }

    const news = await waitForNews.execute(checkOf(tokens.builder), stillOpen());

    expect(news.messages.map((message) => message.body)).toEqual(
      Array.from({ length: 10 }, (_, position) => `Step ${position + 1}.`),
    );
    expect(news.unread_left).toBe(2);
  });

  // Three notes of 16,400 characters fill 49,770 of the 49,939 characters the messages get when no
  // abandonment is told. One abandonment, counted first, leaves room for two.
  it('returns as many messages as fit in 50,000 characters of result', async () => {
    const { tokens, sendMessage, waitForNews } = await createUseCases();
    for (const letter of ['a', 'b', 'c']) {
      await sendOne(sendMessage, note(letter.repeat(16_400)));
    }

    const news = await waitForNews.execute(checkOf(tokens.builder), stillOpen());

    expect(news.messages).toHaveLength(3);
    expect(JSON.stringify(news).length).toBeLessThanOrEqual(50_000);
  });

  it('counts the abandonments it tells first against the 50,000 characters', async () => {
    const { tokens, sendMessage, removeAgent, waitForNews } = await createUseCases();
    await sendOne(sendMessage, {
      sender: 'builder-1',
      token: tokenOf('builder-1'),
      to: 'builder-2',
      kind: 'question',
      body: 'Which lexer?',
    });
    await removeAgent.execute('builder-2');
    for (const letter of ['a', 'b', 'c']) {
      await sendOne(sendMessage, note(letter.repeat(16_400)));
    }

    const news = await waitForNews.execute(checkOf(tokens.builder), stillOpen());

    expect(news.abandoned).toHaveLength(1);
    expect(news.messages.map((message) => message.body[0])).toEqual(['a', 'b']);
    expect(news.unread_left).toBe(1);
    expect(JSON.stringify(news).length).toBeLessThanOrEqual(50_000);
  });

  it('reads and tells at once a question abandoned before it was read, keeping both marks', async () => {
    const { messageRepository, tokens, sendMessage, withdrawQuestion, waitForNews } =
      await createUseCases();
    const question = await sendOne(sendMessage, { ...note('Which parser?'), kind: 'question' });
    await withdrawQuestion.execute('coordinator', tokenOf('coordinator'), question.id);

    const news = await waitForNews.execute(checkOf(tokens.builder), stillOpen());

    expect(news.messages).toMatchObject([{ id: question.id, state: 'read' }]);
    expect(news.abandoned).toMatchObject([{ id: question.id, state: 'read' }]);
    const stored = await messageRepository.findById(MessageId.create(question.id, 'id'));
    expect(stored.getOrThrow().toPrimitives()).toMatchObject({
      state: 'read',
      abandonmentToldAt: sentAt,
    });
  });

  it('tells every untold abandonment and still returns one message when they fill the budget', async () => {
    const { tokens, sendMessage, removeAgent, waitForNews } = await createUseCases();
    for (const count of Array.from({ length: 210 }, (_, position) => position)) {
      await sendOne(sendMessage, {
        sender: 'builder-1',
        token: tokenOf('builder-1'),
        to: 'builder-2',
        kind: 'question',
        body: `Question ${count}?`,
      });
    }
    await removeAgent.execute('builder-2');
    await sendOne(sendMessage, note('Build the parser.'));

    const news = await waitForNews.execute(checkOf(tokens.builder), stillOpen());

    expect(news.abandoned).toHaveLength(210);
    expect(news.messages.map((message) => message.body)).toEqual(['Build the parser.']);
  });

  it('holds the call until news arrives, and returns it', async () => {
    const { newsSignal, tokens, sendMessage, waitForNews } = await createUseCases();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    const sent = await sendOne(sendMessage, note('Build the parser.'));

    expect(await waiting).toMatchObject({
      messages: [{ id: sent.id, state: 'read' }],
      abandoned: [],
      unread_left: 0,
    });
  });

  it('subscribes before it reads, so news committed right after its read still wakes it', async () => {
    const almostOver = new FixedClock(new Date(now.getTime() + 49_900));
    const { transaction, tokens, sendMessage, waitForNews } = await createUseCases(almostOver);
    spyOn(transaction, 'run').mockImplementationOnce(async (work) => {
      const read = await work();
      await sendOne(sendMessage, note('Just in time.'));
      return read;
    });

    const news = await waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );

    expect(news.messages.map((message) => message.body)).toEqual(['Just in time.']);
  });

  it('reads the store again on every raise, and keeps waiting while it finds no news', async () => {
    const { newsSignal, tokens, sendMessage, waitForNews } = await createUseCases();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));
    newsSignal.raise([builderName]);
    await waitFor(() => newsSignal.isWaiting(builderName));

    const sent = await sendOne(sendMessage, note('Build the parser.'));

    expect(await waiting).toMatchObject({ messages: [{ id: sent.id }] });
  });

  it('waits the default 50 seconds when no timeout is given', async () => {
    const almostOver = new FixedClock(new Date(now.getTime() + 49_990));
    const { tokens, waitForNews } = await createUseCases(almostOver);

    const news = await waitForNews.execute(
      { waiter: 'builder-1', token: tokens.builder },
      stillOpen(),
    );

    expect(news).toEqual({ messages: [], abandoned: [], unread_left: 0 });
  });

  it('answers no news when its timeout passes first', async () => {
    const almostOver = new FixedClock(new Date(now.getTime() + 49_990));
    const { tokens, waitForNews } = await createUseCases(almostOver);

    const news = await waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );

    expect(news).toEqual({ messages: [], abandoned: [], unread_left: 0 });
  });

  it('ends with no news when its client aborts', async () => {
    const { newsSignal, tokens, waitForNews } = await createUseCases();
    const client = new AbortController();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      client.signal,
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    client.abort();

    expect(await waiting).toEqual({ messages: [], abandoned: [], unread_left: 0 });
    expect(newsSignal.isWaiting(builderName)).toBe(false);
  });

  it('reads nothing for a client that has already gone, so its messages stay unread', async () => {
    const { messageRepository, tokens, sendMessage, waitForNews } = await createUseCases();
    await sendOne(sendMessage, note('Build the parser.'));
    const client = new AbortController();
    client.abort();

    const news = await waitForNews.execute(checkOf(tokens.builder), client.signal);

    expect(news).toEqual({ messages: [], abandoned: [], unread_left: 0 });
    expect(await messageRepository.countUnreadMessages(builderName)).toBe(1);
  });

  it("ends with token_invalid when the waiter's token is rotated while it waits", async () => {
    const { newsSignal, tokens, rotateAgentToken, waitForNews } = await createUseCases();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    await rotateAgentToken.execute('builder-1');

    await expect(waiting).rejects.toMatchObject({
      code: 'token_invalid',
      message:
        'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
    });
  });

  it('ends with token_invalid when the waiter is removed while it waits', async () => {
    const { newsSignal, tokens, removeAgent, waitForNews } = await createUseCases();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    await removeAgent.execute('builder-1');

    await expect(waiting).rejects.toMatchObject({ code: 'token_invalid' });
  });

  it("refuses a token that is no longer its agent's, reading nothing", async () => {
    const { messageRepository, tokens, sendMessage, rotateAgentToken, waitForNews } =
      await createUseCases();
    await sendOne(sendMessage, note('Build the parser.'));
    await rotateAgentToken.execute('builder-1');

    const waiting = waitForNews.execute(checkOf(tokens.builder), stillOpen());

    await expect(waiting).rejects.toMatchObject({ code: 'token_invalid' });
    expect(await messageRepository.countUnreadMessages(builderName)).toBe(1);
  });

  it('refuses a timeout outside 0 to 600, reading nothing', async () => {
    const { messageRepository, tokens, sendMessage, waitForNews } = await createUseCases();
    await sendOne(sendMessage, note('Build the parser.'));

    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 900 },
      stillOpen(),
    );

    await expect(waiting).rejects.toMatchObject({
      code: 'invalid_argument',
      message: 'timeout_seconds must be an integer from 0 to 600.',
      details: { argument: 'timeout_seconds' },
    });
    expect(await messageRepository.countUnreadMessages(builderName)).toBe(1);
  });

  it('leaves no live wait behind once it returns its news', async () => {
    const { newsSignal, tokens, sendMessage, waitForNews } = await createUseCases();
    await sendOne(sendMessage, note('Build the parser.'));

    await waitForNews.execute({ ...checkOf(tokens.builder), timeoutSeconds: 50 }, stillOpen());

    expect(newsSignal.isWaiting(builderName)).toBe(false);
  });

  it('answers no news when the daemon stops', async () => {
    const { newsSignal, tokens, waitForNews } = await createUseCases();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 600 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    newsSignal.stop();

    expect(await waiting).toEqual({ messages: [], abandoned: [], unread_left: 0 });
  });
});
