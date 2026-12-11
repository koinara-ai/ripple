import { describe, expect, it } from 'bun:test';
import { AddAgentUseCase } from '../../../application/AddAgentUseCase';
import { NewsAnnouncementService } from '../../../application/NewsAnnouncementService';
import { SendMessageUseCase } from '../../../application/SendMessageUseCase';
import { WaitForNewsUseCase } from '../../../application/WaitForNewsUseCase';
import { InMemoryAgentRepository } from '../../../domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '../../../domain/repositories/MessageRepository';
import { InProcessNewsSignal } from '../../../infrastructure/adapters/InProcessNewsSignal';
import { SilentNotifier } from '../../../infrastructure/adapters/SilentNotifier';
import { FixedClock } from '../../fakes/FixedClock';
import { ImmediateTransaction } from '../../fakes/ImmediateTransaction';

const now = new Date('2026-12-11T09:30:12.345Z');
const sentAt = '2026-12-11T09:30:12.345Z';

// The wait tests run on the real in-process news signal, which does no I/O (overview, How each
// part is tested). Its own clock says how much of a wait has passed when it subscribes.
const createUseCases = async () => {
  const agentRepository = new InMemoryAgentRepository();
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const clock = new FixedClock(now);
  const newsSignal = new InProcessNewsSignal(clock);
  const newsAnnouncement = new NewsAnnouncementService(newsSignal, new SilentNotifier());
  const addAgent = new AddAgentUseCase(agentRepository, transaction);
  const tokens = {
    coordinator: await addAgent.execute('coordinator'),
    builder: await addAgent.execute('builder-1'),
  };
  return {
    messageRepository,
    newsSignal,
    tokens,
    sendMessage: new SendMessageUseCase(
      agentRepository,
      messageRepository,
      transaction,
      clock,
      newsAnnouncement,
    ),
    waitForNews: new WaitForNewsUseCase(messageRepository, transaction, clock),
  };
};

const note = (body: string) => ({ sender: 'coordinator', to: 'builder-1', kind: 'note', body });

const stillOpen = () => new AbortController().signal;

describe('Waiting for news', () => {
  it('gives the waiter its unread messages with their content, now read, at once', async () => {
    const { tokens, sendMessage, waitForNews } = await createUseCases();
    const sent = await sendMessage.execute(note('Build the parser.'));

    const news = await waitForNews.execute({
      waiter: 'builder-1',
      token: tokens.builder,
      timeoutSeconds: 50,
      abort: stillOpen(),
    });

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

  it.todo('answers no news at once when the timeout is 0 and there is none');
  it.todo('tells the abandonments the waiter did not cause, once');
  it.todo('returns the batch of read without ids, counting the unread messages left');
  it.todo('counts the abandonments first against the 50,000 characters');
  it.todo('returns one message even when the abandonments fill the budget');
  it.todo('holds the call until news arrives, and returns it');
  it.todo('keeps waiting after a raise that brings it no news');
  it.todo('lets the first of two waits of one agent take the batch, while the other keeps waiting');
  it.todo('answers no news at its deadline');
  it.todo('ends with nothing changed when its client aborts');
  it.todo('reads nothing for a client that has already gone');
  it.todo("ends with token_invalid when the waiter's token is rotated while it waits");
  it.todo('ends with token_invalid when the waiter is removed while it waits');
  it.todo("refuses a token that is no longer its agent's, reading nothing");
  it.todo('refuses a timeout outside 0 to 600, reading nothing');
  it.todo('leaves no subscription behind once it returns');
  it.todo('answers no news when the daemon stops');
});
