import type { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { Maybe } from '@/shared/domain/Maybe';

// A page of a listing whose cursor is a message id: messages, or conversations by their latest
// message. The listing is read with one item more than a page: that one tells whether another page
// follows, and the next page starts after the cursor of the page's last item (overview, Paging).

export const pageSize = 100;

export type Page<Item> = { items: Item[]; nextCursor: Maybe<MessageId> };

type Paging<Item> = { cursorOf: (item: Item) => MessageId; pageSize: number };

export const pageOf = <Item>(listed: Item[], { cursorOf, pageSize }: Paging<Item>): Page<Item> => {
  const items = listed.slice(0, pageSize);
  const lastOnPage = Maybe.fromNullable(items.at(-1));
  return {
    items,
    nextCursor: listed.length > pageSize ? lastOnPage.map(cursorOf) : Maybe.none(),
  };
};
