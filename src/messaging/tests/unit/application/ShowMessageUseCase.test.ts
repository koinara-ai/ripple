import { describe, expect, it } from 'bun:test';
import { ShowMessageUseCase } from '@/messaging/application/ShowMessageUseCase';
import { Message, type MessagePrimitives } from '@/messaging/domain/entities/Message';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';

const question = {
  id: 'msg_3h8j2k5m7n9p1q4r6s8t',
  kind: 'question',
  sender: 'coordinator',
  recipient: 'builder-1',
  conversation: 'msg_3h8j2k5m7n9p1q4r6s8t',
  sentAt: '2026-12-11T09:30:12.345Z',
  state: 'acknowledged',
  readAt: '2026-12-11T09:31:00.000Z',
  acknowledgedAt: '2026-12-11T09:32:00.000Z',
  question: { state: 'pending' },
  body: 'Which parser?',
  idempotencyKey: 'q-1',
} satisfies MessagePrimitives;

const createUseCase = async (stored: MessagePrimitives[]) => {
  const messageRepository = new InMemoryMessageRepository();
  for (const primitives of stored) {
    await messageRepository.save(Message.fromPrimitives(primitives));
  }
  return {
    messageRepository,
    showMessage: new ShowMessageUseCase(messageRepository, new ImmediateTransaction()),
  };
};

describe('Showing a message to the operator', () => {
  it('shows the message with its body, when it was read and acknowledged, and its key', async () => {
    const { showMessage } = await createUseCase([question]);

    const shown = await showMessage.execute(question.id);

    expect(shown).toEqual({
      message: {
        id: question.id,
        kind: 'question',
        from: 'coordinator',
        to: 'builder-1',
        conversation: question.id,
        sent_at: '2026-12-11T09:30:12.345Z',
        state: 'acknowledged',
        question: { state: 'pending' },
        body: 'Which parser?',
      },
      idempotency_key: 'q-1',
      read_at: '2026-12-11T09:31:00.000Z',
      acknowledged_at: '2026-12-11T09:32:00.000Z',
    });
  });

  it('leaves out the times and the key that have no value, and changes nothing', async () => {
    const { readAt, acknowledgedAt, idempotencyKey, ...unread } = question;
    const stored = { ...unread, state: 'unread' } satisfies MessagePrimitives;
    const { messageRepository, showMessage } = await createUseCase([stored]);

    const shown = await showMessage.execute(question.id);

    expect(shown).toEqual({
      message: expect.objectContaining({ id: question.id, state: 'unread' }),
    });
    const after = await messageRepository.findById(MessageId.create(question.id, 'id'));
    expect(after.getOrThrow().toPrimitives()).toEqual(stored);
  });

  it('refuses an id that no message has', async () => {
    const { showMessage } = await createUseCase([question]);
    const unknown = MessageId.generate().toPrimitives();

    const show = showMessage.execute(unknown);

    await expect(show).rejects.toMatchObject({
      code: 'message_unknown',
      message: `No message has the id ${unknown}.`,
      details: { id: unknown },
    });
  });

  it('refuses an id not shaped like a message id, naming it', async () => {
    const { showMessage } = await createUseCase([question]);

    const show = showMessage.execute('msg_1');

    await expect(show).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'id' },
    });
  });
});
