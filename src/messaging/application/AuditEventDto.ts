import type { RecipientState, Trust } from '@/messaging/domain/entities/Message';
import type { KindName } from '@/messaging/domain/value-objects/Kind';

// What an audit hook learns of one change to a message (ADR 0025, "Fields"), with the Message
// shape's names, a missing value left out (ADR 0017). It has no body, so none can reach an audit
// log: a refused body may hold the very secret its hook refused. A stored message's event adds
// sent_at and the state its commit stored; a refused or held one adds the hook and its reason.
export type AuditEventDto = {
  id: string;
  kind: KindName;
  from: string;
  to: string;
  conversation: string;
  reply_to?: string;
  trust?: Trust;
  sent_at?: string;
  state?: RecipientState | 'held' | 'rejected';
  hook?: string;
  reason?: string;
};
