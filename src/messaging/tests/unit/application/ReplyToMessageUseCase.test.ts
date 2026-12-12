import { describe, expect, it, mock, spyOn } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsService } from '@/messaging/application/NewsService';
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
import { tokenHashOf, tokenOf, tokenRefusal } from '@/messaging/tests/unit/testTokens';
import { sendOne } from './sendOne';

const sentAt = '2026-12-11T09:30:12.345Z';
const repliedAt = '2026-12-11T09:35:00.000Z';

const createUseCases = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['coordinator', 'builder-1', 'builder-2'].map((name) =>
      Agent.register(AgentName.create(name), tokenHashOf(name)),
    ),
  );
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new ImmediateTransaction();
  const newsSignal = new QuietNewsSignal();
  const news = new NewsService(
    messageRepository,
    newsSignal,
    { notify: mock() },
    new FixedClock(new Date(sentAt)),
  );
  return {
    agentRepository,
    messageRepository,
    transaction,
    newsSignal,
    sendMessage: new SendMessageUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(sentAt)),
      news,
    ),
    replyToMessage: new ReplyToMessageUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      agentRepository,
      messageRepository,
      transaction,
      new FixedClock(new Date(repliedAt)),
      news,
    ),
    withdrawQuestion: new WithdrawQuestionUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      messageRepository,
      transaction,
      news,
    ),
    removeAgent: new RemoveAgentUseCase(
      new AgentLookupService(agentRepository),
      agentRepository,
      messageRepository,
      transaction,
      news,
    ),
  };
};

const findStored = async (messageRepository: InMemoryMessageRepository, id: string) =>
  (await messageRepository.findById(MessageId.create(id, 'id'))).getOrThrow().toPrimitives();

const openCount = (messageRepository: InMemoryMessageRepository, agent: string) =>
  messageRepository.countOpenMessages(AgentName.create(agent));

const fromCoordinator = {
  sender: 'coordinator',
  token: tokenOf('coordinator'),
  to: 'builder-1',
  kind: 'note',
  body: 'Build the parser.',
};

const fromBuilder = {
  replier: 'builder-1',
  token: tokenOf('builder-1'),
  kind: 'note',
  body: 'On it.',
};

describe('Replying to a message', () => {
  it("stores the reply in its sender's inbox, in its conversation, and gives a receipt", async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);

    const receipt = await replyToMessage.execute({
      replier: 'builder-1',
      token: tokenOf('builder-1'),
      message: handover.id,
      kind: 'question',
      body: 'Which parser?',
    });

    expect(receipt).toEqual({
      id: receipt.id,
      conversation: handover.id,
      to: 'coordinator',
      sent_at: repliedAt,
      replay: false,
    });
    expect(await findStored(messageRepository, receipt.id)).toEqual({
      id: receipt.id,
      kind: 'question',
      sender: 'builder-1',
      recipient: 'coordinator',
      conversation: handover.id,
      replyTo: handover.id,
      sentAt: repliedAt,
      state: 'unread',
      question: { state: 'pending' },
      body: 'Which parser?',
    });
  });

  it('acknowledges the message it replies to, in the same call', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);

    await replyToMessage.execute({ ...fromBuilder, message: handover.id });

    expect(await findStored(messageRepository, handover.id)).toMatchObject({
      state: 'acknowledged',
      acknowledgedAt: repliedAt,
    });
  });

  it('joins the conversation of the first message when it replies to a reply', async () => {
    const { sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);
    const reply = await replyToMessage.execute({ ...fromBuilder, message: handover.id });

    const counterReply = await replyToMessage.execute({
      replier: 'coordinator',
      token: tokenOf('coordinator'),
      message: reply.id,
      kind: 'note',
      body: 'Keep it small.',
    });

    expect(counterReply).toMatchObject({ conversation: handover.id, to: 'builder-1' });
  });

  it('answers a question the replier received, back to its asker', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });

    const answer = await replyToMessage.execute({
      ...fromBuilder,
      kind: 'answer',
      message: question.id,
    });

    expect(answer).toMatchObject({ conversation: question.id, to: 'coordinator' });
    expect(await findStored(messageRepository, answer.id)).toMatchObject({
      kind: 'answer',
      replyTo: question.id,
    });
  });

  it('keeps the first acknowledgement of a message replied to again', async () => {
    const { agentRepository, messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);
    await replyToMessage.execute({ ...fromBuilder, message: handover.id });
    const later = new ReplyToMessageUseCase(
      new AgentLookupService(agentRepository),
      new MessageLookupService(messageRepository),
      agentRepository,
      messageRepository,
      new ImmediateTransaction(),
      new FixedClock(new Date('2026-12-11T10:00:00.000Z')),
      new NewsService(
        messageRepository,
        new QuietNewsSignal(),
        { notify: mock() },
        new FixedClock(new Date(sentAt)),
      ),
    );

    await later.execute({ ...fromBuilder, message: handover.id });

    expect(await findStored(messageRepository, handover.id)).toMatchObject({
      state: 'acknowledged',
      acknowledgedAt: repliedAt,
    });
  });

  it('refuses a message the replier neither sent nor received, storing nothing', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const others = await sendOne(sendMessage, { ...fromCoordinator, to: 'builder-2' });
    const unknown = MessageId.generate().toPrimitives();

    const refusals = await Promise.all(
      [others.id, unknown].map((message) =>
        replyToMessage.execute({ ...fromBuilder, message }).catch((error: unknown) => error),
      ),
    );

    expect(refusals).toMatchObject([
      { code: 'message_unknown', details: { id: others.id } },
      { code: 'message_unknown', details: { id: unknown } },
    ]);
    expect(await openCount(messageRepository, 'coordinator')).toBe(0);
  });

  it('sends a reply to a message the replier sent to its recipient, leaving it open', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);

    const receipt = await replyToMessage.execute({
      ...fromBuilder,
      replier: 'coordinator',
      token: tokenOf('coordinator'),
      message: handover.id,
    });

    expect(await findStored(messageRepository, receipt.id)).toMatchObject({
      sender: 'coordinator',
      recipient: 'builder-1',
      conversation: handover.id,
      replyTo: handover.id,
    });
    expect(await openCount(messageRepository, 'builder-1')).toBe(2);
    expect(await findStored(messageRepository, handover.id)).toMatchObject({ state: 'unread' });
  });

  it('refuses an answer to a question the replier asked, storing nothing', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });

    const answer = replyToMessage.execute({
      ...fromBuilder,
      kind: 'answer',
      replier: 'coordinator',
      token: tokenOf('coordinator'),
      message: question.id,
    });

    await expect(answer).rejects.toMatchObject({
      code: 'not_recipient',
      details: { id: question.id },
    });
    expect(await openCount(messageRepository, 'builder-1')).toBe(1);
    expect(await findStored(messageRepository, question.id)).toMatchObject({
      state: 'unread',
      question: { state: 'pending' },
    });
  });

  it('refuses an answer to a message that is not a question, storing nothing', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);

    const answer = replyToMessage.execute({ ...fromBuilder, kind: 'answer', message: handover.id });

    await expect(answer).rejects.toMatchObject({
      code: 'not_a_question',
      message: `${handover.id} is a note, not a question: only a question takes an answer. Reply with another kind (note, question or result), or acknowledge it if it needs no response.`,
      details: { id: handover.id },
    });
    expect(await openCount(messageRepository, 'coordinator')).toBe(0);
    expect(await findStored(messageRepository, handover.id)).toMatchObject({ state: 'unread' });
  });

  it('refuses a reply to a removed agent, storing nothing and acknowledging nothing', async () => {
    const { agentRepository, messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);
    const coordinator = (
      await agentRepository.findByName(AgentName.create('coordinator'))
    ).getOrThrow();
    coordinator.remove();
    await agentRepository.save(coordinator);

    const reply = replyToMessage.execute({ ...fromBuilder, message: handover.id });

    await expect(reply).rejects.toMatchObject({
      code: 'recipient_removed',
      message: 'coordinator was removed and will never read a message.',
    });
    expect(await openCount(messageRepository, 'coordinator')).toBe(0);
    expect(await findStored(messageRepository, handover.id)).toMatchObject({ state: 'unread' });
  });

  it('refuses a kind, a body or a message id that breaks its rules, before judging the message', async () => {
    const { messageRepository, replyToMessage } = createUseCases();
    const unknown = MessageId.generate().toPrimitives();
    const replies = [
      { ...fromBuilder, message: unknown, kind: 'task' },
      { ...fromBuilder, message: unknown, body: 'y'.repeat(20_001) },
      { ...fromBuilder, message: unknown, body: ' \n' },
      { ...fromBuilder, message: 'first' },
    ];

    const refusals = await Promise.all(
      replies.map((reply) => replyToMessage.execute(reply).catch((error: unknown) => error)),
    );

    expect(refusals).toMatchObject([
      { code: 'invalid_argument', details: { argument: 'kind' } },
      { code: 'body_too_long', details: { limit: 20_000 } },
      { code: 'invalid_argument', details: { argument: 'body' } },
      { code: 'invalid_argument', details: { argument: 'message' } },
    ]);
    expect(await openCount(messageRepository, 'coordinator')).toBe(0);
  });

  it('settles the question with its first answer', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });

    const answer = await replyToMessage.execute({
      ...fromBuilder,
      kind: 'answer',
      message: question.id,
    });

    expect(await findStored(messageRepository, question.id)).toMatchObject({
      state: 'acknowledged',
      question: { state: 'answered', answer: answer.id },
    });
  });

  it('settles a question its recipient acknowledged with a counter-question', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });
    await replyToMessage.execute({ ...fromBuilder, kind: 'question', message: question.id });

    const answer = await replyToMessage.execute({
      ...fromBuilder,
      kind: 'answer',
      message: question.id,
    });

    expect(await findStored(messageRepository, question.id)).toMatchObject({
      state: 'acknowledged',
      question: { state: 'answered', answer: answer.id },
    });
  });

  it('refuses a second answer, naming the first and storing nothing', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });
    const first = await replyToMessage.execute({
      ...fromBuilder,
      kind: 'answer',
      message: question.id,
    });

    const second = replyToMessage.execute({
      ...fromBuilder,
      kind: 'answer',
      body: 'The slow one.',
      message: question.id,
    });

    await expect(second).rejects.toMatchObject({
      code: 'question_answered',
      details: { id: question.id, answer: first.id },
    });
    expect(await openCount(messageRepository, 'coordinator')).toBe(1);
    expect(await findStored(messageRepository, question.id)).toMatchObject({
      question: { state: 'answered', answer: first.id },
    });
  });

  it('refuses an answer to a withdrawn question, storing nothing and acknowledging nothing', async () => {
    const { messageRepository, sendMessage, replyToMessage, withdrawQuestion } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });
    await withdrawQuestion.execute('coordinator', tokenOf('coordinator'), question.id);

    const answer = replyToMessage.execute({ ...fromBuilder, kind: 'answer', message: question.id });

    await expect(answer).rejects.toMatchObject({
      code: 'question_abandoned',
      details: { id: question.id, cause: 'withdrawn' },
    });
    expect(await openCount(messageRepository, 'coordinator')).toBe(0);
    expect(await findStored(messageRepository, question.id)).toMatchObject({
      state: 'unread',
      question: { state: 'abandoned', cause: 'withdrawn' },
    });
  });

  it('refuses an answer to a question its removed asker abandoned, before refusing the asker', async () => {
    const { messageRepository, sendMessage, replyToMessage, removeAgent } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });
    await removeAgent.execute('coordinator');

    const answer = replyToMessage.execute({ ...fromBuilder, kind: 'answer', message: question.id });

    await expect(answer).rejects.toMatchObject({
      code: 'question_abandoned',
      message: `${question.id} was abandoned: coordinator was removed. It needs no answer.`,
      details: { id: question.id, cause: 'removed', removed: 'coordinator' },
    });
    expect(await openCount(messageRepository, 'coordinator')).toBe(0);
    expect(await findStored(messageRepository, question.id)).toMatchObject({ state: 'unread' });
  });

  it('judges an answer before whether its recipient was removed', async () => {
    const { agentRepository, messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);
    const coordinator = (
      await agentRepository.findByName(AgentName.create('coordinator'))
    ).getOrThrow();
    coordinator.remove();
    await agentRepository.save(coordinator);

    const answer = replyToMessage.execute({ ...fromBuilder, kind: 'answer', message: handover.id });

    await expect(answer).rejects.toMatchObject({ code: 'not_a_question' });
    expect(await findStored(messageRepository, handover.id)).toMatchObject({ state: 'unread' });
  });

  it('announces the reply to the sender of the message it replies to, once it is committed', async () => {
    const { transaction, newsSignal, sendMessage, replyToMessage } = createUseCases();
    const note = await sendOne(sendMessage, fromCoordinator);
    const events: string[] = [];
    spyOn(transaction, 'run').mockImplementation(async (work) => {
      const result = await work();
      events.push('commit');
      return result;
    });
    spyOn(newsSignal, 'raise').mockImplementation((agents) => {
      events.push(`raise ${agents.map((agent) => agent.value).join(', ')}`);
    });

    await replyToMessage.execute({ ...fromBuilder, message: note.id });

    expect(events).toEqual(['commit', 'raise coordinator']);
  });

  it('announces nothing for a refused reply or a replay, which store nothing new', async () => {
    const { newsSignal, sendMessage, replyToMessage } = createUseCases();
    const note = await sendOne(sendMessage, fromCoordinator);
    const keyed = { ...fromBuilder, message: note.id, idempotencyKey: 'reply-1' };
    await replyToMessage.execute(keyed);
    const raise = spyOn(newsSignal, 'raise');

    await replyToMessage.execute(keyed);
    await replyToMessage
      .execute({ ...fromBuilder, kind: 'answer', message: note.id })
      .catch(() => 'refused');

    expect(raise).not.toHaveBeenCalled();
  });
});

describe('Replying again with an idempotency key', () => {
  it('stores the reply with the key its replier gave it', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);

    const receipt = await replyToMessage.execute({
      ...fromBuilder,
      message: handover.id,
      idempotencyKey: 'reply-1',
    });

    expect(await findStored(messageRepository, receipt.id)).toMatchObject({
      idempotencyKey: 'reply-1',
    });
  });

  it('replays a reply repeated with its key, storing nothing new', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);
    const keyed = { ...fromBuilder, message: handover.id, idempotencyKey: 'reply-1' };
    const first = await replyToMessage.execute(keyed);

    const again = await replyToMessage.execute(keyed);

    expect(again).toEqual({ ...first, replay: true });
    expect(await openCount(messageRepository, 'coordinator')).toBe(1);
  });

  it('refuses the key for other content, naming the first message and storing nothing', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);
    const other = await sendOne(sendMessage, { ...fromCoordinator, body: 'Build the lexer.' });
    const keyed = { ...fromBuilder, message: handover.id, idempotencyKey: 'reply-1' };
    const first = await replyToMessage.execute(keyed);
    const sent = await sendOne(sendMessage, {
      ...fromCoordinator,
      sender: 'builder-1',
      token: tokenOf('builder-1'),
      to: 'coordinator',
      idempotencyKey: 'sent-1',
    });

    const refusals = await Promise.all(
      [
        { ...keyed, body: 'On it, now.' },
        { ...keyed, kind: 'result' },
        { ...keyed, message: other.id },
        { ...keyed, message: MessageId.generate().toPrimitives() },
        { ...keyed, idempotencyKey: 'sent-1' },
      ].map((reply) => replyToMessage.execute(reply).catch((error: unknown) => error)),
    );

    const conflictWith = (existing: string) => ({
      code: 'idempotency_key_conflict',
      details: { existing },
    });
    expect(refusals).toMatchObject([
      {
        ...conflictWith(first.id),
        message: `You already sent ${first.id} with the idempotency key "reply-1" and other content. To retry, repeat the same arguments. For a new message, use a new key.`,
      },
      conflictWith(first.id),
      conflictWith(first.id),
      conflictWith(first.id),
      conflictWith(sent.id),
    ]);
    expect(await openCount(messageRepository, 'coordinator')).toBe(2);
    expect(await findStored(messageRepository, other.id)).toMatchObject({ state: 'unread' });
  });

  it('replays an answer through its key once its question is answered', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });
    const keyed = {
      ...fromBuilder,
      kind: 'answer',
      message: question.id,
      idempotencyKey: 'answer-1',
    };
    const first = await replyToMessage.execute(keyed);

    const again = await replyToMessage.execute(keyed);

    expect(again).toEqual({ ...first, replay: true });
    expect(await findStored(messageRepository, question.id)).toMatchObject({
      question: { state: 'answered', answer: first.id },
    });
    expect(await openCount(messageRepository, 'coordinator')).toBe(1);
  });

  it('refuses a key that a send to several agents used, naming the first message of that send', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);
    const [first] = await sendMessage.execute({
      ...fromCoordinator,
      sender: 'builder-1',
      token: tokenOf('builder-1'),
      to: ['coordinator', 'builder-2'],
      idempotencyKey: 'tell-all',
    });

    const reply = replyToMessage.execute({
      ...fromBuilder,
      message: handover.id,
      idempotencyKey: 'tell-all',
    });

    await expect(reply).rejects.toMatchObject({
      code: 'idempotency_key_conflict',
      details: { existing: first.id },
    });
    expect(await openCount(messageRepository, 'coordinator')).toBe(1);
    expect(await findStored(messageRepository, handover.id)).toMatchObject({ state: 'unread' });
  });

  it('judges an answer repeated under its key with other content as a key conflict', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const question = await sendOne(sendMessage, { ...fromCoordinator, kind: 'question' });
    const keyed = { ...fromBuilder, kind: 'answer', message: question.id, idempotencyKey: 'a-1' };
    const first = await replyToMessage.execute(keyed);

    const refusals = await Promise.all(
      [
        { ...keyed, body: 'The small one.' },
        { ...keyed, body: 'The small one.', idempotencyKey: 'a-2' },
      ].map((answer) => replyToMessage.execute(answer).catch((error: unknown) => error)),
    );

    expect(refusals).toMatchObject([
      { code: 'idempotency_key_conflict', details: { existing: first.id } },
      { code: 'question_answered', details: { id: question.id, answer: first.id } },
    ]);
    expect(await openCount(messageRepository, 'coordinator')).toBe(1);
  });

  it('replays a reply after its recipient was removed', async () => {
    const { sendMessage, replyToMessage, removeAgent } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);
    const keyed = { ...fromBuilder, message: handover.id, idempotencyKey: 'reply-1' };
    const first = await replyToMessage.execute(keyed);
    await removeAgent.execute('coordinator');

    const again = await replyToMessage.execute(keyed);

    expect(again).toEqual({ ...first, replay: true });
  });

  it('lets two repliers use the same key', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const toBuilder = await sendOne(sendMessage, fromCoordinator);
    const toOther = await sendOne(sendMessage, { ...fromCoordinator, to: 'builder-2' });

    const receipts = [
      await replyToMessage.execute({ ...fromBuilder, message: toBuilder.id, idempotencyKey: 'k' }),
      await replyToMessage.execute({
        ...fromBuilder,
        replier: 'builder-2',
        token: tokenOf('builder-2'),
        message: toOther.id,
        idempotencyKey: 'k',
      }),
    ];

    expect(receipts.map((receipt) => receipt.replay)).toEqual([false, false]);
    expect(await openCount(messageRepository, 'coordinator')).toBe(2);
  });

  it('refuses a malformed key before judging the message, storing nothing', async () => {
    const { messageRepository, replyToMessage } = createUseCases();

    const reply = replyToMessage.execute({
      ...fromBuilder,
      message: MessageId.generate().toPrimitives(),
      idempotencyKey: 'not a key',
    });

    await expect(reply).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'idempotency_key' },
    });
    expect(await openCount(messageRepository, 'coordinator')).toBe(0);
  });
});

describe('Replying for an agent whose token is not the one the call came with', () => {
  it('refuses with token_invalid, storing no reply and acknowledging nothing', async () => {
    const { messageRepository, sendMessage, replyToMessage } = createUseCases();
    const handover = await sendOne(sendMessage, fromCoordinator);

    const reply = replyToMessage.execute({
      ...fromBuilder,
      token: tokenOf('builder-2'),
      message: handover.id,
    });

    await expect(reply).rejects.toMatchObject(tokenRefusal);
    expect(await openCount(messageRepository, 'coordinator')).toBe(0);
    expect(await findStored(messageRepository, handover.id)).toMatchObject({ state: 'unread' });
  });
});
