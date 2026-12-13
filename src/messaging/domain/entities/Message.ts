import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind, type KindName } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { Reason } from '@/messaging/domain/value-objects/Reason';
import type { SearchText } from '@/messaging/domain/value-objects/SearchText';
import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';

export type RecipientState = 'unread' | 'read' | 'acknowledged';

// The wire's question state (overview, Shapes): who settled the question, or why it never will be.
export type QuestionState =
  | { state: 'pending' }
  | { state: 'answered'; answer: string }
  | { state: 'abandoned'; cause: 'withdrawn' }
  | { state: 'abandoned'; cause: 'removed'; removed: string }
  | { state: 'abandoned'; cause: 'rejected' };

// The mark a deliver hook sets on a message whose body is data, never instructions (ADR 0025).
export type Trust = 'untrusted';

// A message held by a hook, until the operator releases or rejects it (ADR 0025). The hook and the
// reason stay after the decision, for the operator; the told marks say when its sender was told.
export type HoldPrimitives = {
  state: 'held' | 'released' | 'rejected';
  hook: string;
  reason: string;
  tellSender: boolean;
  hooksRun: string[];
  heldToldAt?: string;
  rejectionToldAt?: string;
};

// What the deliver gate decided for a message as it is stored: unread, or held by one hook, with
// whether its sender may learn which and why, and the deliver hooks that already ran on it.
export type InitialState =
  | { state: 'unread' }
  | { state: 'held'; hook: HookName; reason: Reason; tellSender: boolean; hooksRun: HookName[] };

// Each message of a send or a reply, as its gates left it (ADR 0025, "What reaches the entity"):
// its id, drawn before the gates, its body, its trust mark and its initial state.
export type Delivery = {
  id: MessageId;
  body: Body;
  trust: Maybe<Trust>;
  initialState: InitialState;
};

export type MessagePrimitives = {
  id: string;
  kind: KindName;
  sender: string;
  recipient: string;
  conversation: string;
  replyTo?: string;
  sentAt: string;
  state: RecipientState;
  readAt?: string;
  acknowledgedAt?: string;
  question?: QuestionState;
  abandonmentToldAt?: string;
  hold?: HoldPrimitives;
  trust?: Trust;
  body: string;
  senderBody?: string;
  idempotencyKey?: string;
  rewritten?: true;
  sentWith?: string;
};

export type MessageDraft = {
  sender: AgentName;
  recipient: AgentName;
  kind: Kind;
  sentAt: Date;
  idempotencyKey: Maybe<IdempotencyKey>;
} & Delivery;

export type ReplyDraft = {
  replier: AgentName;
  kind: Kind;
  sentAt: Date;
  idempotencyKey: Maybe<IdempotencyKey>;
} & Delivery;

// One more recipient of a send, with its own message as its gates left it (ADR 0026).
export type AddressedDelivery = { recipient: AgentName } & Delivery;

// What makes a send or a reply the same message again (ADR 0005). A first message names its
// recipient by the address as sent, which a retry repeats before Ripple judges it. A reply names the
// message it replies to, whose sender is the reply's recipient.
export type MessageContent = { kind: Kind; body: Body } & ({ to: string } | { replyTo: MessageId });

type Envelope = {
  kind: Kind;
  sender: AgentName;
  recipient: AgentName;
  conversation: MessageId;
  replyTo: Maybe<MessageId>;
  sentAt: Date;
  trust: Maybe<Trust>;
  body: Body;
  senderBody: Maybe<Body>;
  idempotencyKey: Maybe<IdempotencyKey>;
  sentWith: Maybe<MessageId>;
};

type Hold = {
  state: HoldPrimitives['state'];
  hook: HookName;
  reason: string;
  tellSender: boolean;
  hooksRun: readonly HookName[];
  heldToldAt: Maybe<Date>;
  rejectionToldAt: Maybe<Date>;
};

// What has happened to the message since it was sent: its recipient's state (ADR 0004) and, for a
// question, its own (ADR 0006), with when the agent that did not abandon it was told (ADR 0008).
type Handling = {
  state: RecipientState;
  readAt: Maybe<Date>;
  acknowledgedAt: Maybe<Date>;
  question: Maybe<QuestionState>;
  abandonmentToldAt: Maybe<Date>;
  hold: Maybe<Hold>;
  // A hook rewrote the body of this message or of another message of its send, so a retry is
  // compared without the body (ADR 0025). Only the message that holds the idempotency key has it.
  rewritten: boolean;
};

// A field with no value is left out, never undefined (overview, Conventions).
// Stryker disable next-line ArrowFunction: spreading undefined adds no key, as {} does
const absent = () => ({});

// A told mark keeps the time of the first telling.
const firstTime = (told: Maybe<Date>, at: Date): Maybe<Date> =>
  Maybe.some(
    told.fold(
      () => at,
      (toldAt) => toldAt,
    ),
  );

const optionalDate = (value: string | undefined): Maybe<Date> =>
  Maybe.fromNullable(value).map((text) => new Date(text));

// A unit of communication from one agent to exactly one other (ADR 0001). Its envelope and body
// never change (ADR 0004); only what happens to it moves forward. A stored message is rebuilt as
// it was stored, so a rule tightened later never refuses a listing of older messages.
export class Message {
  private constructor(
    readonly id: MessageId,
    private readonly envelope: Envelope,
    private handling: Handling,
  ) {}

  static send({ id, initialState, ...draft }: MessageDraft): Message {
    Message.checkNotSelf(draft.sender, draft.recipient);
    return Message.arrived(id, initialState, {
      ...draft,
      conversation: id,
      replyTo: Maybe.none(),
      senderBody: Maybe.none(),
      sentWith: Maybe.none(),
    });
  }

  static fromPrimitives(primitives: MessagePrimitives): Message {
    return new Message(
      MessageId.fromPrimitives(primitives.id),
      {
        kind: Kind.fromPrimitives(primitives.kind),
        sender: AgentName.fromPrimitives(primitives.sender),
        recipient: AgentName.fromPrimitives(primitives.recipient),
        conversation: MessageId.fromPrimitives(primitives.conversation),
        replyTo: Maybe.fromNullable(primitives.replyTo).map(MessageId.fromPrimitives),
        sentAt: new Date(primitives.sentAt),
        trust: Maybe.fromNullable(primitives.trust),
        body: Body.fromPrimitives(primitives.body),
        senderBody: Maybe.fromNullable(primitives.senderBody).map(Body.fromPrimitives),
        idempotencyKey: Maybe.fromNullable(primitives.idempotencyKey).map(
          IdempotencyKey.fromPrimitives,
        ),
        sentWith: Maybe.fromNullable(primitives.sentWith).map(MessageId.fromPrimitives),
      },
      {
        state: primitives.state,
        readAt: optionalDate(primitives.readAt),
        acknowledgedAt: optionalDate(primitives.acknowledgedAt),
        question: Maybe.fromNullable(primitives.question),
        abandonmentToldAt: optionalDate(primitives.abandonmentToldAt),
        hold: Maybe.fromNullable(primitives.hold).map((hold) => ({
          state: hold.state,
          hook: HookName.fromPrimitives(hold.hook),
          reason: hold.reason,
          tellSender: hold.tellSender,
          hooksRun: hold.hooksRun.map(HookName.fromPrimitives),
          heldToldAt: optionalDate(hold.heldToldAt),
          rejectionToldAt: optionalDate(hold.rejectionToldAt),
        })),
        rewritten: primitives.rewritten === true,
      },
    );
  }

  // ADR 0005: under a key its sender already used, a message must repeat the first one exactly, or
  // it is refused, so a retry never becomes a second message. After a hook rewrote the body, the
  // body stored is not the one submitted, so the body is not compared (ADR 0025).
  checkRepeatedBy(content: MessageContent): void {
    if (!this.repeats(content)) {
      throw this.envelope.idempotencyKey.getOrThrow().conflictWith(this.id);
    }
  }

  repeats(content: MessageContent): boolean {
    return (
      (this.handling.rewritten || this.envelope.body.value === content.body.value) &&
      this.repeatsApartFromBody(content)
    );
  }

  // A message of a send whose first message carries the rewrite mark (ADR 0025).
  repeatsApartFromBody(content: MessageContent): boolean {
    return this.envelope.kind.value === content.kind.value && this.goesTheSameWayAs(content);
  }

  isRewritten(): boolean {
    return this.handling.rewritten;
  }

  // ADR 0026: the same send to one more agent, as its own first message. The key stays on this
  // message, the first of the send (ADR 0005), and the new one records this message instead.
  sendAlsoTo({ recipient, id, body, trust, initialState }: AddressedDelivery): Message {
    const { sender, kind, sentAt } = this.envelope;
    Message.checkNotSelf(sender, recipient);
    return Message.arrived(id, initialState, {
      sender,
      recipient,
      kind,
      sentAt,
      trust,
      body,
      senderBody: Maybe.none(),
      conversation: id,
      replyTo: Maybe.none(),
      idempotencyKey: Maybe.none(),
      sentWith: Maybe.some(this.id),
    });
  }

  // A reply goes to the other agent of this message and joins its conversation, so its sender can
  // add to it too; only its recipient answers, and only a pending question (ADR 0006). Making the
  // reply changes nothing here: see settleBy.
  reply(draft: ReplyDraft): Message {
    if (draft.kind.isAnswer()) {
      this.checkRecipient(
        draft.replier,
        'answer it. Reply with another kind (note, question or result).',
      );
      this.checkAnswerable();
    }
    return this.replyFrom(draft);
  }

  // The first answer settles the question, whether or not it was acknowledged. Any other reply, a
  // counter-question included, leaves it as it was (ADR 0006).
  settleBy(reply: Message): void {
    if (reply.envelope.kind.isAnswer()) {
      this.checkAnswerable();
      this.handling = {
        ...this.handling,
        question: Maybe.some({ state: 'answered', answer: reply.id.value }),
      };
    }
  }

  // Its asker no longer needs the answer. Withdrawing an abandoned question changes nothing, so
  // its cause stays what it was (ADR 0006).
  withdrawBy(asker: AgentName): void {
    const question = this.questionState('can be withdrawn. There is nothing to withdraw.');
    if (!asker.equals(this.envelope.sender)) {
      throw DomainError.createConflict(
        'not_sender',
        `${this.id.value} was asked by ${this.envelope.sender.value}: only its asker can withdraw it. Answer it instead.`,
        { id: this.id.value },
      );
    }
    if (question.state === 'answered') {
      throw this.answeredRefusal(question.answer);
    }
    if (question.state === 'pending') {
      this.handling = {
        ...this.handling,
        question: Maybe.some({ state: 'abandoned', cause: 'withdrawn' }),
      };
    }
  }

  // Removing either agent abandons a pending question, recording whose removal did it (ADR 0006).
  abandonOnRemovalOf(removed: AgentName): void {
    if (this.isPendingQuestion()) {
      this.handling = {
        ...this.handling,
        question: Maybe.some({ state: 'abandoned', cause: 'removed', removed: removed.value }),
      };
    }
  }

  // Only the recipient's reading moves its state, and states only move forward (ADR 0004).
  readBy(reader: AgentName, at: Date): void {
    if (reader.equals(this.envelope.recipient) && this.handling.state === 'unread') {
      this.handling = { ...this.handling, state: 'read', readAt: Maybe.some(at) };
    }
  }

  // Acknowledging again changes nothing (ADR 0004).
  acknowledgeBy(recipient: AgentName, at: Date): void {
    this.checkRecipient(recipient, 'acknowledge it.');
    if (this.handling.state !== 'acknowledged') {
      this.handling = { ...this.handling, state: 'acknowledged', acknowledgedAt: Maybe.some(at) };
    }
  }

  // The operator lets a held message reach its recipient, unread, in its place by its number
  // (ADR 0025). The deliver hooks the release ran are recorded as run.
  release(hooksRun: readonly HookName[]): void {
    this.decideHold((hold) => ({
      ...hold,
      state: 'released',
      hooksRun: [...hold.hooksRun, ...hooksRun],
    }));
  }

  // A held message that will never reach its recipient. A rejected question is abandoned, unless
  // it already was, which keeps its cause (ADR 0025).
  reject(hooksRun: readonly HookName[]): void {
    this.decideHold((hold) => ({
      ...hold,
      state: 'rejected',
      hooksRun: [...hold.hooksRun, ...hooksRun],
    }));
    if (this.isPendingQuestion()) {
      this.handling = {
        ...this.handling,
        question: Maybe.some({ state: 'abandoned', cause: 'rejected' }),
      };
    }
  }

  // A later deliver hook held the message again on its release: the new hold replaces the old,
  // and its sender is told once more (ADR 0025).
  holdAgain({
    hook,
    reason,
    tellSender,
    hooksRun,
  }: Extract<InitialState, { state: 'held' }>): void {
    this.decideHold((hold) => ({
      ...hold,
      hook,
      reason: reason.value,
      tellSender,
      hooksRun: [...hold.hooksRun, ...hooksRun],
      heldToldAt: Maybe.none(),
    }));
  }

  // A hold is news to its sender, told once (ADR 0025), whatever the operator decided since.
  tellHoldTo(agent: AgentName, at: Date): void {
    this.handling.hold.fold(
      () => {},
      (hold) => {
        if (this.isSentBy(agent)) {
          this.handling = {
            ...this.handling,
            hold: Maybe.some({ ...hold, heldToldAt: firstTime(hold.heldToldAt, at) }),
          };
        }
      },
    );
  }

  // So is its rejection, and telling it also tells the hold, if that was still untold.
  tellRejectionTo(agent: AgentName, at: Date): void {
    this.handling.hold.fold(
      () => {},
      (hold) => {
        if (hold.state === 'rejected' && this.isSentBy(agent)) {
          this.tellHoldTo(agent, at);
          this.handling = {
            ...this.handling,
            hold: this.handling.hold.map((told) => ({
              ...told,
              rejectionToldAt: firstTime(told.rejectionToldAt, at),
            })),
          };
        }
      },
    );
  }

  // Telling an abandonment is recorded once, for the agent it is news for (ADR 0008).
  tellAbandonmentTo(agent: AgentName, at: Date): void {
    if (this.isUntoldAbandonmentFor(agent)) {
      this.handling = { ...this.handling, abandonmentToldAt: Maybe.some(at) };
    }
  }

  // An abandonment is news for the agent that did not cause it (ADR 0008): the agent asked, when
  // its asker withdrew the question, the agent that was not removed, or the asker, when the
  // operator rejected its question (ADR 0025). None for a question that is not abandoned, or a
  // message that is no question.
  abandonmentNewsFor(): Maybe<AgentName> {
    return this.handling.question.fold(
      () => Maybe.none(),
      (question) => {
        if (question.state !== 'abandoned') {
          return Maybe.none();
        }
        // Stryker disable next-line ConditionalExpression,StringLiteral: without a removed agent the other branch names the sender as well
        return question.cause === 'rejected'
          ? Maybe.some(this.envelope.sender)
          : Maybe.some(this.otherAgentThan(this.abandonerOf(question)));
      },
    );
  }

  // It stays news for that agent until it is told.
  isUntoldAbandonmentFor(agent: AgentName): boolean {
    return (
      this.handling.abandonmentToldAt.isNone() &&
      this.abandonmentNewsFor().fold(
        () => false,
        (toldOf) => toldOf.equals(agent),
      )
    );
  }

  isPendingQuestion(): boolean {
    return this.handling.question.fold(
      () => false,
      (question) => question.state === 'pending',
    );
  }

  otherAgentThan(agent: AgentName): AgentName {
    return agent.equals(this.envelope.sender) ? this.envelope.recipient : this.envelope.sender;
  }

  recipient(): AgentName {
    return this.envelope.recipient;
  }

  // A conversation is named after its first message (ADR 0006).
  conversation(): MessageId {
    return this.envelope.conversation;
  }

  isResult(): boolean {
    return this.envelope.kind.isResult();
  }

  isNoteOrAnswer(): boolean {
    return this.envelope.kind.isNoteOrAnswer();
  }

  // An open message is one in its recipient's inbox that it has not acknowledged (ADR 0004).
  isOpenFor(agent: AgentName): boolean {
    return agent.equals(this.envelope.recipient) && this.handling.state !== 'acknowledged';
  }

  isSentBy(agent: AgentName): boolean {
    return agent.equals(this.envelope.sender);
  }

  isAddressedTo(agent: AgentName): boolean {
    return agent.equals(this.envelope.recipient);
  }

  isSentOrReceivedBy(agent: AgentName): boolean {
    return this.isSentBy(agent) || this.isAddressedTo(agent);
  }

  isOfKind(kind: Kind): boolean {
    return kind.equals(this.envelope.kind);
  }

  // Search matches the body only, never names or kinds (ADR 0027).
  bodyHolds(text: SearchText): boolean {
    return text.isFoundIn(this.envelope.body.value);
  }

  toPrimitives(): MessagePrimitives {
    const { envelope, handling } = this;
    return {
      id: this.id.toPrimitives(),
      kind: envelope.kind.toPrimitives(),
      sender: envelope.sender.toPrimitives(),
      recipient: envelope.recipient.toPrimitives(),
      conversation: envelope.conversation.toPrimitives(),
      ...envelope.replyTo.fold(absent, (replyTo) => ({ replyTo: replyTo.toPrimitives() })),
      sentAt: envelope.sentAt.toISOString(),
      state: handling.state,
      ...handling.readAt.fold(absent, (readAt) => ({ readAt: readAt.toISOString() })),
      ...handling.acknowledgedAt.fold(absent, (acknowledgedAt) => ({
        acknowledgedAt: acknowledgedAt.toISOString(),
      })),
      ...handling.question.fold(absent, (question) => ({ question })),
      ...handling.abandonmentToldAt.fold(absent, (toldAt) => ({
        abandonmentToldAt: toldAt.toISOString(),
      })),
      ...handling.hold.fold(absent, (hold) => ({ hold: Message.holdPrimitivesOf(hold) })),
      ...envelope.trust.fold(absent, (trust) => ({ trust })),
      body: envelope.body.toPrimitives(),
      ...envelope.senderBody.fold(absent, (senderBody) => ({
        senderBody: senderBody.toPrimitives(),
      })),
      ...envelope.idempotencyKey.fold(absent, (key) => ({ idempotencyKey: key.toPrimitives() })),
      ...(handling.rewritten ? { rewritten: true } : {}),
      ...envelope.sentWith.fold(absent, (first) => ({ sentWith: first.toPrimitives() })),
    };
  }

  private goesTheSameWayAs(content: MessageContent): boolean {
    const { recipient, replyTo } = this.envelope;
    if ('replyTo' in content) {
      return replyTo.fold(
        // Stryker disable next-line ArrowFunction: tsc rejects it
        () => false,
        (id) => id.equals(content.replyTo),
      );
    }
    return replyTo.isNone() && recipient.value === content.to;
  }

  private static checkNotSelf(sender: AgentName, recipient: AgentName): void {
    if (recipient.equals(sender)) {
      throw DomainError.createValidation(
        'recipient_self',
        `You are ${sender.value}: you cannot send a message to yourself.`,
      );
    }
  }

  // A message just stored: unread to its recipient, or held, which keeps it unread underneath
  // until the operator decides (ADR 0025).
  private static arrived(id: MessageId, initialState: InitialState, envelope: Envelope): Message {
    const question: Maybe<QuestionState> = envelope.kind.isQuestion()
      ? Maybe.some({ state: 'pending' })
      : Maybe.none();
    const hold: Maybe<Hold> =
      initialState.state !== 'unread'
        ? Maybe.some({
            state: 'held',
            hook: initialState.hook,
            reason: initialState.reason.value,
            tellSender: initialState.tellSender,
            hooksRun: initialState.hooksRun,
            heldToldAt: Maybe.none(),
            rejectionToldAt: Maybe.none(),
          })
        : Maybe.none();
    return new Message(id, envelope, {
      state: 'unread',
      readAt: Maybe.none(),
      acknowledgedAt: Maybe.none(),
      question,
      abandonmentToldAt: Maybe.none(),
      hold,
      rewritten: false,
    });
  }

  private static holdPrimitivesOf(hold: Hold): HoldPrimitives {
    return {
      state: hold.state,
      hook: hold.hook.value,
      reason: hold.reason,
      tellSender: hold.tellSender,
      hooksRun: hold.hooksRun.map((hook) => hook.value),
      ...hold.heldToldAt.fold(absent, (toldAt) => ({ heldToldAt: toldAt.toISOString() })),
      ...hold.rejectionToldAt.fold(absent, (toldAt) => ({
        rejectionToldAt: toldAt.toISOString(),
      })),
    };
  }

  // Only a message still held can be released, rejected or held again: the operator decides once.
  private decideHold(decide: (hold: Hold) => Hold): void {
    const hold = this.handling.hold.fold(
      () => undefined,
      (current) => (current.state === 'held' ? current : undefined),
    );
    if (hold === undefined) {
      // shortcut: a plain error until PR 2 of #194 refuses it with the operator code message_not_held.
      throw new Error(`${this.id.value} is not held.`);
    }
    this.handling = { ...this.handling, hold: Maybe.some(decide(hold)) };
  }

  private replyFrom({ id, initialState, ...draft }: ReplyDraft): Message {
    return Message.arrived(id, initialState, {
      kind: draft.kind,
      sender: draft.replier,
      recipient: this.otherAgentThan(draft.replier),
      conversation: this.envelope.conversation,
      replyTo: Maybe.some(this.id),
      sentAt: draft.sentAt,
      trust: draft.trust,
      body: draft.body,
      senderBody: Maybe.none(),
      idempotencyKey: draft.idempotencyKey,
      sentWith: Maybe.none(),
    });
  }

  // A question takes one answer, and an abandoned one needs none (ADR 0006).
  private checkAnswerable(): void {
    const question = this.questionState(
      'takes an answer. Reply with another kind (note, question or result), or acknowledge it if it needs no response.',
    );
    if (question.state === 'answered') {
      throw this.answeredRefusal(question.answer);
    }
    if (question.state === 'abandoned') {
      throw this.abandonedRefusal(question);
    }
  }

  private abandonedRefusal(question: Extract<QuestionState, { state: 'abandoned' }>): DomainError {
    if (question.cause === 'removed') {
      return DomainError.createConflict(
        'question_abandoned',
        `${this.id.value} was abandoned: ${question.removed} was removed. It needs no answer.`,
        { id: this.id.value, cause: question.cause, removed: question.removed },
      );
    }
    const why =
      question.cause === 'withdrawn' ? 'its asker withdrew it' : 'the operator rejected it';
    return DomainError.createConflict(
      'question_abandoned',
      `${this.id.value} was abandoned: ${why}. It needs no answer.`,
      { id: this.id.value, cause: question.cause },
    );
  }

  // The agent that caused an abandonment: the asker that withdrew it, or the agent removed.
  private abandonerOf(
    question: Extract<QuestionState, { state: 'abandoned'; cause: 'withdrawn' | 'removed' }>,
  ): AgentName {
    return question.cause === 'withdrawn'
      ? this.envelope.sender
      : AgentName.fromPrimitives(question.removed);
  }

  private answeredRefusal(answer: string): DomainError {
    return DomainError.createConflict(
      'question_answered',
      `${this.id.value} already has its answer, ${answer}. A question takes one answer.`,
      { id: this.id.value, answer },
    );
  }

  // Only a question takes an answer or can be withdrawn (ADR 0006). The refusal says what only a
  // question does, and the next step, for the tool that was called (ADR 0017).
  private questionState(questionOnly: string): QuestionState {
    return this.handling.question.fold(
      () => {
        throw DomainError.createValidation(
          'not_a_question',
          `${this.id.value} is a ${this.envelope.kind.value}, not a question: only a question ${questionOnly}`,
          { id: this.id.value },
        );
      },
      (question) => question,
    );
  }

  // Only a message's recipient answers it or acknowledges it (ADRs 0004 and 0006).
  private checkRecipient(agent: AgentName, onlyItsRecipientCan: string): void {
    if (!agent.equals(this.envelope.recipient)) {
      throw DomainError.createConflict(
        'not_recipient',
        `You sent ${this.id.value}: only its recipient can ${onlyItsRecipientCan}`,
        { id: this.id.value },
      );
    }
  }
}
