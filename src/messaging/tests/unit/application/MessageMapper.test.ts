import { describe, expect, it } from 'bun:test';
import { MessageMapper } from '@/messaging/application/MessageMapper';
import { Message } from '@/messaging/domain/entities/Message';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { Maybe } from '@/shared/domain/Maybe';

describe('The message mapper', () => {
  it('summarises a reply in the wire order, with the message it replies to and no body', () => {
    const reply = Message.fromPrimitives({
      id: 'msg_7k2m9x4q8r1t5v3w6y0z',
      kind: 'answer',
      sender: 'builder-1',
      recipient: 'coordinator',
      conversation: 'msg_3h8j2k5m7n9p1q4r6s8t',
      replyTo: 'msg_3h8j2k5m7n9p1q4r6s8t',
      sentAt: '2026-12-11T09:30:12.345Z',
      state: 'read',
      readAt: '2026-12-11T09:31:00.000Z',
      body: 'The fast one.',
    });

    const summary = MessageMapper.toSummary(reply);

    expect(JSON.stringify(summary)).toBe(
      '{"id":"msg_7k2m9x4q8r1t5v3w6y0z","kind":"answer","from":"builder-1","to":"coordinator","conversation":"msg_3h8j2k5m7n9p1q4r6s8t","reply_to":"msg_3h8j2k5m7n9p1q4r6s8t","sent_at":"2026-12-11T09:30:12.345Z","state":"read"}',
    );
  });

  it('writes a message in the wire order, the envelope first and its question state before its body', () => {
    const question = Message.fromPrimitives({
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
      body: 'Which parser?\nThe fast one?',
      idempotencyKey: 'q-1',
    });

    const message = MessageMapper.toMessage(question);

    expect(JSON.stringify(message)).toBe(
      '{"id":"msg_3h8j2k5m7n9p1q4r6s8t","kind":"question","from":"coordinator","to":"builder-1","conversation":"msg_3h8j2k5m7n9p1q4r6s8t","sent_at":"2026-12-11T09:30:12.345Z","state":"acknowledged","question":{"state":"pending"},"body":"Which parser?\\nThe fast one?"}',
    );
    expect(message).not.toHaveProperty('trust');
  });

  it('names no next cursor on the last page, and the cursor when another page follows', () => {
    const cursor = MessageId.create('msg_3h8j2k5m7n9p1q4r6s8t', 'cursor');

    const wires = [Maybe.none<MessageId>(), Maybe.some(cursor)].map((nextCursor) =>
      MessageMapper.toNextCursor({ items: [], nextCursor }),
    );

    expect(wires).toEqual([{}, { next_cursor: 'msg_3h8j2k5m7n9p1q4r6s8t' }]);
  });
});
