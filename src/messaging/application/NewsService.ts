import type { Message } from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import {
  type Batch,
  batchLimit,
  type MessageSize,
  resultLimit,
  takeBatch,
  takeWithin,
} from '@/messaging/domain/services/unreadBatch';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Clock } from '@/shared/application/ports/Clock';
import { Maybe } from '@/shared/domain/Maybe';
import type { CommittedChanges } from './CommittedChanges';
import { MessageMapper } from './MessageMapper';
import type { NewsCountDto } from './NewsCountDto';
import type { NewsDto } from './NewsDto';
import type { NewsSignal, SignalEnd } from './ports/NewsSignal';
import type { Notifier } from './ports/Notifier';

// What a take returns, and what it moved from unread.
export type Taken = { news: NewsDto; changes: CommittedChanges };

// More held entries than fit in one result, so a wait never reads a runaway sender's every hold:
// an entry takes at least about 170 characters of the 50,000.
const heldLimit = 300;

// A message takes its JSON in the result and the comma that separates it from the next (ADR 0017).
const sizeInResult = (message: Message): number =>
  JSON.stringify(MessageMapper.toMessage(message)).length + 1;

// A take that acknowledges sizes a note or an answer in the state its result carries,
// acknowledged, 6 characters longer than unread.
const sizeAcknowledgedInResult = (message: Message): number =>
  message.isNoteOrAnswer()
    ? JSON.stringify({ ...MessageMapper.toMessage(message), state: 'acknowledged' }).length + 1
    : sizeInResult(message);

// News is what an agent has not been told yet (ADR 0008). This service finds it, counts it, takes
// it for a wait, fits and marks read's batch inside the caller's transaction, and tells it after a
// commit.
export class NewsService {
  constructor(
    private readonly messageRepository: MessageRepository,
    private readonly newsSignal: NewsSignal,
    private readonly notifier: Notifier,
    private readonly clock: Clock,
  ) {}

  // Marks nothing (ADR 0009).
  async count(agent: AgentName): Promise<NewsCountDto> {
    const abandoned = await this.messageRepository.findUntoldAbandonments(agent);
    return {
      unread: await this.messageRepository.countUnreadMessages(agent),
      other: abandoned.length + (await this.messageRepository.countUntoldHolds(agent)),
    };
  }

  // Wait's result (ADR 0008): every untold abandonment, and a batch of unread messages within the
  // budget, the batch marked read and the abandonments told; none when the agent has no news. A
  // take marks what it returns, in the same transaction (ADR 0008): the two takes are the only
  // commands here that answer. It also gives what it moved, for the caller to report once the
  // transaction commits (ADR 0025).
  take(waiter: AgentName): Promise<Maybe<Taken>> {
    // Stryker disable next-line ArrowFunction: undefined filters as false does
    return this.takeMarking(waiter, sizeInResult, () => false);
  }

  // The same take, which also acknowledges the notes and answers it returns (ADR 0008, amended).
  // Questions and results stay open.
  takeAcknowledging(waiter: AgentName): Promise<Maybe<Taken>> {
    return this.takeMarking(waiter, sizeAcknowledgedInResult, (message) =>
      message.isNoteOrAnswer(),
    );
  }

  // Every message taken is unread: one it acknowledges moves to acknowledged alone, the others to
  // read (ADR 0025).
  private async takeMarking(
    waiter: AgentName,
    sizeOf: MessageSize,
    acknowledges: (message: Message) => boolean,
  ): Promise<Maybe<Taken>> {
    const { abandoned, unread, holds } = await this.find(waiter);
    if (unread.length === 0 && abandoned.length === 0 && holds.length === 0) {
      return Maybe.none();
    }
    const held = this.holdsWithin(waiter, holds, abandoned);
    const frame = {
      messages: [],
      abandoned: abandoned.map(MessageMapper.toSummary),
      held: held.map(({ entry }) => entry),
      unread_left: Number.MAX_SAFE_INTEGER,
    };
    const { taken } = this.batchWithin(unread, frame, sizeOf);
    const acknowledged = taken.filter(acknowledges);
    await this.markRead(waiter, taken);
    const acknowledgedAt = this.clock.now();
    for (const message of acknowledged) {
      message.acknowledgeBy(waiter, acknowledgedAt);
      await this.messageRepository.save(message);
    }
    const toldAt = this.clock.now();
    for (const question of abandoned) {
      question.tellAbandonmentTo(waiter, toldAt);
      await this.messageRepository.save(question);
    }
    for (const { message, entry } of held) {
      if (entry.state === 'rejected') {
        message.tellRejectionTo(waiter, toldAt);
      } else {
        message.tellHoldTo(waiter, toldAt);
      }
      await this.messageRepository.save(message);
    }
    return Maybe.some({
      news: {
        messages: taken.map(MessageMapper.toMessage),
        abandoned: abandoned.map(MessageMapper.toSummary),
        held: held.map(({ entry }) => entry),
        unread_left: await this.messageRepository.countUnreadMessages(waiter),
      },
      changes: { read: taken.filter((message) => !acknowledges(message)), acknowledged },
    });
  }

  // The untold holds and rejections, oldest first, while they fit in the room the abandonments
  // leave, and always one; the rest wait for the next wait (ADR 0025).
  private holdsWithin(waiter: AgentName, holds: Message[], abandoned: Message[]) {
    const entryOf = (message: Message) =>
      MessageMapper.toHeldEntry(message, message.untoldHoldFor(waiter).getOrThrow());
    const frame = {
      messages: [],
      abandoned: abandoned.map(MessageMapper.toSummary),
      held: [],
      unread_left: Number.MAX_SAFE_INTEGER,
    };
    const room = resultLimit - JSON.stringify(frame).length;
    const told = takeWithin(holds, room, (message) => JSON.stringify(entryOf(message)).length + 1);
    return told.map((message) => ({ message, entry: entryOf(message) }));
  }

  // The batch of the candidates that fits in a result beside the frame. The budget is measured on
  // the result's text, its compact JSON (ADR 0017): the frame is the result with no messages and
  // every other field at its largest, so the whole result stays within the limit.
  batchWithin(candidates: Message[], frame: object, sizeOf: MessageSize = sizeInResult): Batch {
    return takeBatch(candidates, resultLimit - JSON.stringify(frame).length, sizeOf);
  }

  // Marks read the messages addressed to the reader, in the caller's transaction; a message it
  // sent stays as it was (ADR 0004).
  async markRead(reader: AgentName, messages: Message[]): Promise<void> {
    const readAt = this.clock.now();
    for (const message of messages) {
      message.readBy(reader, readAt);
      await this.messageRepository.save(message);
    }
  }

  // A wait subscribes before it reads, so a raise between the two is not lost (ADR 0008).
  next(agent: AgentName, deadline: Date, abort: AbortSignal): Promise<SignalEnd> {
    return this.newsSignal.next(agent, deadline, abort);
  }

  // Tells what a commit changed, after it and outside its transaction (ADRs 0008 and 0009). It
  // decides who is told. Every live wait of an agent with news reads the store again. An agent
  // with no live wait is idle, or between two waits, so the notifier may wake it; one in a wait is
  // already working on its news.
  afterCommit({
    sent = [],
    heldOrRejected = [],
    released = [],
    abandoned = [],
    revoked = [],
  }: CommittedChanges): void {
    const told = [
      ...sent.map((message) => (message.isHeld() ? message.sender() : message.recipient())),
      ...heldOrRejected.map((message) => message.sender()),
      ...released.map((message) => message.recipient()),
      // A recipient that never saw a held question is not told of its abandonment (ADR 0025).
      ...abandoned.flatMap((question) =>
        question.abandonmentNewsFor().fold(
          () => [],
          (agent) => (question.isVisibleTo(agent) ? [agent] : []),
        ),
      ),
    ];
    // Before any later news: a forgotten agent is reached again only through its next request.
    for (const agent of revoked) {
      this.forgetHints(agent);
    }
    const raised = [...told, ...revoked];
    if (raised.length === 0) {
      return;
    }
    const idle = this.distinct(told).filter((agent) => !this.newsSignal.isWaiting(agent));
    this.newsSignal.raise(raised);
    for (const agent of idle) {
      this.notifyHint(agent);
    }
  }

  // A question abandoned before it was read is both unread and an untold abandonment, and one the
  // agent sent may be both an untold abandonment and an untold hold: one instance takes every mark
  // (the invariant of the told marks, Message).
  private async find(
    agent: AgentName,
  ): Promise<{ abandoned: Message[]; unread: Message[]; holds: Message[] }> {
    const abandoned = await this.messageRepository.findUntoldAbandonments(agent);
    const unread = await this.messageRepository.findUnreadMessages(agent, batchLimit);
    const holds = await this.messageRepository.findUntoldHolds(agent, heldLimit);
    const sameInstance = (message: Message) =>
      abandoned.find((question) => question.id.equals(message.id)) ?? message;
    return {
      abandoned,
      holds: holds.map(sameInstance),
      unread: unread.map(
        (message) => abandoned.find((question) => question.id.equals(message.id)) ?? message,
      ),
    };
  }

  // ADR 0004: a notification is a hint, and one that fails changes nothing. The commit has already
  // succeeded, and the next wait finds the news. An adapter logs its own failures (see Notifier):
  // this is the last guard, so that one that throws anyway never fails the use case.
  private notifyHint(agent: AgentName): void {
    try {
      this.notifier.notify(agent);
    } catch {
      // Nothing to undo: the hint is lost, and the news waits in the store.
    }
  }

  // As a hint: an adapter that throws anyway never fails the use case.
  private forgetHints(agent: AgentName): void {
    try {
      this.notifier.forget(agent);
    } catch {
      // The next request of the agent with a valid token replaces what was not forgotten.
    }
  }

  private distinct(agents: AgentName[]): AgentName[] {
    return agents.filter(
      (agent, position) => agents.findIndex((other) => other.equals(agent)) === position,
    );
  }
}
