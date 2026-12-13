import { describe, expect, it } from 'bun:test';
import { Message } from '@/messaging/domain/entities/Message';
import { pageOf, pageSize } from '@/messaging/domain/services/messagePage';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';

const notes = (count: number) =>
  Array.from({ length: count }, (_unused, index) =>
    Message.send({
      sender: AgentName.create('coordinator'),
      recipient: AgentName.create('builder-1'),
      kind: Kind.createForFirstMessage('note'),
      ...delivered(Body.create(`Note ${index + 1}.`)),
      sentAt: new Date('2026-12-11T09:30:12.345Z'),
      idempotencyKey: Maybe.none(),
    }),
  );

describe('A page of messages', () => {
  it('holds a whole listing of at most a page, with no next page', () => {
    const listed = notes(pageSize);

    const page = pageOf(listed, { cursorOf: (message) => message.id, pageSize });

    expect(page.items).toEqual(listed);
    expect(page.nextCursor.isNone()).toBe(true);
  });

  it('holds a page of a longer listing, and starts the next page after its last message', () => {
    const listed = notes(pageSize + 1);

    const page = pageOf(listed, { cursorOf: (message) => message.id, pageSize });

    expect(page.items).toEqual(listed.slice(0, pageSize));
    expect(page.nextCursor.map((id) => id.value).getOrThrow()).toBe(
      String(listed[pageSize - 1]?.id.value),
    );
  });

  it('holds no message and no next page for an empty listing', () => {
    const page = pageOf([], { cursorOf: (message: Message) => message.id, pageSize });

    expect(page.items).toEqual([]);
    expect(page.nextCursor.isNone()).toBe(true);
  });

  it('pages by the size and the cursor it is given', () => {
    const listed = notes(3);

    const page = pageOf(listed, { cursorOf: (message) => message.id, pageSize: 2 });

    expect(page.items).toEqual(listed.slice(0, 2));
    expect(page.nextCursor.map((id) => id.value).getOrThrow()).toBe(String(listed[1]?.id.value));
  });
});
