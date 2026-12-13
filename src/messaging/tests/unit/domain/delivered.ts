import type { Delivery, HooksLeft } from '@/messaging/domain/entities/Message';
import type { Body } from '@/messaging/domain/value-objects/Body';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { Maybe } from '@/shared/domain/Maybe';

// A message as it is stored when no hook changes or holds it: what every send made before hooks.
export const delivered = (body: Body): Delivery => ({
  id: MessageId.generate(),
  body,
  trust: Maybe.none(),
  senderBody: Maybe.none(),
  rewritten: false,
  initialState: { state: 'unread' },
});

// What hooks that rewrote and marked nothing leave on a message that carried no trust mark.
export const leftUnchanged: HooksLeft = { rewrite: Maybe.none(), trust: Maybe.none() };
