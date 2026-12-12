import { describe, expect, it, mock, spyOn } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { NewsService } from '@/messaging/application/NewsService';
import { WaitForNewsUseCase } from '@/messaging/application/WaitForNewsUseCase';
import { Agent } from '@/messaging/domain/entities/Agent';
import { Message } from '@/messaging/domain/entities/Message';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { InProcessNewsSignal } from '@/messaging/infrastructure/adapters/InProcessNewsSignal';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { Maybe } from '@/shared/domain/Maybe';

const now = new Date('2026-12-11T09:30:12.345Z');
const builderName = AgentName.create('builder-1');

// The wait tests run on the real in-process news signal, which does no I/O (overview, How each
// part is tested). Its own clock says how much of a wait has passed when it subscribes. What news
// an agent has is the news service's own suite: here a message is stored and reported as a send
// commits it, and an agent is changed in the store and reported as a rotation or a removal.
const createUseCase = async (signalClock = new FixedClock(now)) => {
  const agentRepository = new InMemoryAgentRepository();
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const clock = new FixedClock(now);
  const newsSignal = new InProcessNewsSignal(signalClock);
  const news = new NewsService(messageRepository, newsSignal, { notify: mock() }, clock);
  for (const name of ['coordinator', 'builder-1']) {
    await agentRepository.save(Agent.register(AgentName.create(name), tokenHashOf(name)));
  }
  const deliver = async (body: string) => {
    const message = Message.send({
      sender: AgentName.create('coordinator'),
      recipient: builderName,
      kind: Kind.create('note'),
      body: Body.create(body),
      sentAt: now,
      idempotencyKey: Maybe.none(),
    });
    await messageRepository.save(message);
    news.afterCommit({ sent: [message] });
    return { id: message.id.value };
  };
  const revoke = async (change: (builder: Agent) => void) => {
    const builder = (await agentRepository.findByName(builderName)).getOrThrow();
    change(builder);
    await agentRepository.save(builder);
    news.afterCommit({ revoked: [builderName] });
  };
  return {
    messageRepository,
    transaction,
    newsSignal,
    tokens: { builder: tokenOf('builder-1') },
    deliver,
    rotateToken: () => revoke((builder) => builder.rotateToken(tokenHashOf('builder-1-rotated'))),
    remove: () => revoke((builder) => builder.remove()),
    waitForNews: new WaitForNewsUseCase(
      new AgentLookupService(agentRepository),
      news,
      transaction,
      clock,
    ),
  };
};

const stillOpen = () => new AbortController().signal;

// Awaits an observable fact rather than a fixed delay (testing standards).
const waitFor = async (condition: () => boolean) => {
  while (!condition()) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const checkOf = (token: string) => ({ waiter: 'builder-1', token, timeoutSeconds: 0 });

describe('Waiting for news', () => {
  it('gives the waiter its news at once, its messages now read', async () => {
    const { tokens, deliver, waitForNews } = await createUseCase();
    const sent = await deliver('Build the parser.');

    const news = await waitForNews.execute(
      { waiter: 'builder-1', token: tokens.builder, timeoutSeconds: 50 },
      stillOpen(),
    );

    expect(news).toMatchObject({ messages: [{ id: sent.id, state: 'read' }] });
  });

  it('answers no news at once when the timeout is 0 and there is none', async () => {
    const { newsSignal, tokens, waitForNews } = await createUseCase();

    const news = await waitForNews.execute(checkOf(tokens.builder), stillOpen());

    expect(news).toEqual({ messages: [], abandoned: [], unread_left: 0 });
    expect(newsSignal.isWaiting(builderName)).toBe(false);
  });

  it('holds the call until news arrives, and returns it', async () => {
    const { newsSignal, tokens, deliver, waitForNews } = await createUseCase();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    const sent = await deliver('Build the parser.');

    expect(await waiting).toMatchObject({
      messages: [{ id: sent.id, state: 'read' }],
      abandoned: [],
      unread_left: 0,
    });
  });

  it('subscribes before it reads, so news committed right after its read still wakes it', async () => {
    const almostOver = new FixedClock(new Date(now.getTime() + 49_900));
    const { transaction, tokens, deliver, waitForNews } = await createUseCase(almostOver);
    spyOn(transaction, 'run').mockImplementationOnce(async (work) => {
      const read = await work();
      await deliver('Just in time.');
      return read;
    });

    const news = await waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );

    expect(news.messages.map((message) => message.body)).toEqual(['Just in time.']);
  });

  it('reads the store again on every raise, and keeps waiting while it finds no news', async () => {
    const { newsSignal, tokens, deliver, waitForNews } = await createUseCase();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));
    newsSignal.raise([builderName]);
    await waitFor(() => newsSignal.isWaiting(builderName));

    const sent = await deliver('Build the parser.');

    expect(await waiting).toMatchObject({ messages: [{ id: sent.id }] });
  });

  it('waits the default 50 seconds when no timeout is given', async () => {
    const almostOver = new FixedClock(new Date(now.getTime() + 49_990));
    const { tokens, waitForNews } = await createUseCase(almostOver);

    const news = await waitForNews.execute(
      { waiter: 'builder-1', token: tokens.builder },
      stillOpen(),
    );

    expect(news).toEqual({ messages: [], abandoned: [], unread_left: 0 });
  });

  it('answers no news when its timeout passes first', async () => {
    const almostOver = new FixedClock(new Date(now.getTime() + 49_990));
    const { tokens, waitForNews } = await createUseCase(almostOver);

    const news = await waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );

    expect(news).toEqual({ messages: [], abandoned: [], unread_left: 0 });
  });

  it('ends with no news when its client aborts', async () => {
    const { newsSignal, tokens, waitForNews } = await createUseCase();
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
    const { messageRepository, tokens, deliver, waitForNews } = await createUseCase();
    await deliver('Build the parser.');
    const client = new AbortController();
    client.abort();

    const news = await waitForNews.execute(checkOf(tokens.builder), client.signal);

    expect(news).toEqual({ messages: [], abandoned: [], unread_left: 0 });
    expect(await messageRepository.countUnreadMessages(builderName)).toBe(1);
  });

  it("ends with token_invalid when the waiter's token is rotated while it waits", async () => {
    const { newsSignal, tokens, rotateToken, waitForNews } = await createUseCase();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    await rotateToken();

    await expect(waiting).rejects.toMatchObject({
      code: 'token_invalid',
      message:
        'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
    });
  });

  it('ends with token_invalid when the waiter is removed while it waits', async () => {
    const { newsSignal, tokens, remove, waitForNews } = await createUseCase();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 50 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    await remove();

    await expect(waiting).rejects.toMatchObject({ code: 'token_invalid' });
  });

  it("refuses a token that is no longer its agent's, reading nothing", async () => {
    const { messageRepository, tokens, rotateToken, deliver, waitForNews } = await createUseCase();
    await deliver('Build the parser.');
    await rotateToken();

    const waiting = waitForNews.execute(checkOf(tokens.builder), stillOpen());

    await expect(waiting).rejects.toMatchObject({ code: 'token_invalid' });
    expect(await messageRepository.countUnreadMessages(builderName)).toBe(1);
  });

  it('refuses a timeout outside 0 to 600, reading nothing', async () => {
    const { messageRepository, tokens, deliver, waitForNews } = await createUseCase();
    await deliver('Build the parser.');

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
    const { newsSignal, tokens, deliver, waitForNews } = await createUseCase();
    await deliver('Build the parser.');

    await waitForNews.execute({ ...checkOf(tokens.builder), timeoutSeconds: 50 }, stillOpen());

    expect(newsSignal.isWaiting(builderName)).toBe(false);
  });

  it('answers no news when the daemon stops', async () => {
    const { newsSignal, tokens, waitForNews } = await createUseCase();
    const waiting = waitForNews.execute(
      { ...checkOf(tokens.builder), timeoutSeconds: 600 },
      stillOpen(),
    );
    await waitFor(() => newsSignal.isWaiting(builderName));

    newsSignal.stop();

    expect(await waiting).toEqual({ messages: [], abandoned: [], unread_left: 0 });
  });
});
