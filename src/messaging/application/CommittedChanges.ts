import type { Message } from '@/messaging/domain/entities/Message';
import type { RefusedMessage } from '@/messaging/domain/services/passage';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// What a commit changed, reported by a use case right after the commit: news to tell (ADR 0008)
// and events to audit (ADR 0025). Each service reads what it needs.
export type CommittedChanges = {
  // Messages the commit stored: news for their recipients, or for their senders when held
  // (ADR 0025).
  sent?: Message[];
  // Messages the commit held again, or rejected: news for their senders (ADR 0025).
  heldOrRejected?: Message[];
  // Messages the commit released: news for their recipients (ADR 0025).
  released?: Message[];
  // Questions the commit abandoned: news for the agent that did not cause it.
  abandoned?: Message[];
  // Agents whose token the commit revoked: their waits check it again, and the notifier forgets
  // them. No news.
  revoked?: AgentName[];
  // Messages the commit moved from unread to read: audited, no news.
  read?: Message[];
  // Messages the commit moved to acknowledged, from unread or read: audited, no news.
  acknowledged?: Message[];
  // The messages of a send or a reply its hooks refused, in the order of `to`: audited, no news.
  refused?: RefusedMessage[];
};
