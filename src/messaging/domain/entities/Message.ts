import { DomainError } from '../../../shared/domain/DomainError';
import { Maybe } from '../../../shared/domain/Maybe';
import type { AgentName } from '../value-objects/AgentName';
import type { Body } from '../value-objects/Body';
import type { IdempotencyKey } from '../value-objects/IdempotencyKey';
import type { Kind, KindName } from '../value-objects/Kind';
import { MessageId } from '../value-objects/MessageId';

export type RecipientState = 'unread' | 'read' | 'acknowledged';

// The wire's question state (overview, Shapes): who settled the question, or why it never will be.
export type QuestionState =
  | { state: 'pending' }
  | { state: 'answered'; answer: string }
  | { state: 'abandoned'; cause: 'withdrawn' }
  | { state: 'abandoned'; cause: 'removed'; removed: string };

export type MessagePrimitives = {
  id: string;
  kind: KindName;
  sender: string;
  recipient: string;
  conversation: string;
  sentAt: string;
  state: RecipientState;
  question?: QuestionState;
  body: string;
  idempotencyKey?: string;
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
  idempotencyKey: Maybe<IdempotencyKey>;
};

// A unit of communication from one agent to exactly one other (ADR 0001). Its envelope and body
// never change (ADR 0004); only its recipient's state moves forward.
export class Message {
  private constructor(
    readonly id: MessageId,
    private readonly envelope: Envelope,
    private readonly state: RecipientState,
    private readonly question: Maybe<QuestionState>,
  ) {}

  static send(draft: MessageDraft): Message {
    if (draft.recipient.equals(draft.sender)) {
      throw DomainError.createValidation(
        'recipient_self',
        `You are ${draft.sender.value}: you cannot send a message to yourself.`,
      );
    }
    const id = MessageId.generate();
    const question: Maybe<QuestionState> = draft.kind.isQuestion()
      ? Maybe.some({ state: 'pending' })
      : Maybe.none();
    return new Message(id, { ...draft, conversation: id }, 'unread', question);
  }

  toPrimitives(): MessagePrimitives {
    const { kind, sender, recipient, conversation, sentAt, body, idempotencyKey } = this.envelope;
    return {
      id: this.id.toPrimitives(),
      kind: kind.toPrimitives(),
      sender: sender.toPrimitives(),
      recipient: recipient.toPrimitives(),
      conversation: conversation.toPrimitives(),
      sentAt: sentAt.toISOString(),
      state: this.state,
      ...this.question.fold(
        () => ({}),
        (question) => ({ question }),
      ),
      body: body.toPrimitives(),
      ...idempotencyKey.fold(
        () => ({}),
        (key) => ({ idempotencyKey: key.toPrimitives() }),
      ),
    };
  }
}
