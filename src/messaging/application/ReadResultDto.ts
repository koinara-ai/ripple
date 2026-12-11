import type { MessageDto } from './MessageDto';

// What read returns (overview, Tools): the messages, how many of the reader's messages are still
// unread, and the named messages left out to keep the result within its budget.
export type ReadResultDto = {
  messages: MessageDto[];
  unread_left: number;
  not_returned?: string[];
};
