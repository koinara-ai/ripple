import type { Maybe } from '../../../shared/domain/Maybe';
import type { AgentName } from '../value-objects/AgentName';
import type { Body } from '../value-objects/Body';
import type { IdempotencyKey } from '../value-objects/IdempotencyKey';
import type { Kind, KindName } from '../value-objects/Kind';
import { MessageId } from '../value-objects/MessageId';

export type RecipientState = 'unread' | 'read' | 'acknowledged';

export type MessagePrimitives = {
  id: string;
  kind: KindName;
  sender: string;
  recipient: string;
  conversation: string;
  sentAt: string;
  state: RecipientState;
  body: string;
};

export type MessageDraft = {
  sender: AgentName;
  recipient: AgentName;
  kind: Kind;
  body: Body;
  sentAt: Date;
  idempotencyKey: Maybe<IdempotencyKey>;
};

type Envelope = {
  kind: Kind;
  sender: AgentName;
  recipient: AgentName;
  conversation: MessageId;
  sentAt: Date;
  body: Body;
};

// A unit of communication from one agent to exactly one other (ADR 0001). Its envelope and body
// never change (ADR 0004); only its recipient's state moves forward.
export class Message {
  private constructor(
    readonly id: MessageId,
    private readonly envelope: Envelope,
    private readonly state: RecipientState,
  ) {}

  static send(draft: MessageDraft): Message {
    const id = MessageId.generate();
    return new Message(id, { ...draft, conversation: id }, 'unread');
  }

  toPrimitives(): MessagePrimitives {
    const { kind, sender, recipient, conversation, sentAt, body } = this.envelope;
    return {
      id: this.id.toPrimitives(),
      kind: kind.toPrimitives(),
      sender: sender.toPrimitives(),
      recipient: recipient.toPrimitives(),
      conversation: conversation.toPrimitives(),
      sentAt: sentAt.toISOString(),
      state: this.state,
      body: body.toPrimitives(),
    };
  }
}
