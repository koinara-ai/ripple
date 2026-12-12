import type { Message } from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import {
  type Batch,
  batchLimit,
  type MessageSize,
  resultLimit,
  takeBatch,
} from '@/messaging/domain/services/unreadBatch';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { Clock } from '@/shared/application/ports/Clock';
import { Maybe } from '@/shared/domain/Maybe';
import { MessageMapper } from './MessageMapper';
import type { NewsCountDto } from './NewsCountDto';
import type { NewsDto } from './NewsDto';
import type { NewsSignal, SignalEnd } from './ports/NewsSignal';
import type { Notifier } from './ports/Notifier';

// What a commit changed that can be news (ADR 0008), reported by a use case right after the commit.
export type CommittedChanges = {
  // Messages the commit stored: news for their recipients.
  sent?: Message[];
  // Questions the commit abandoned: news for the agent that did not cause it.
  abandoned?: Message[];
  // Agents whose token the commit revoked: their waits check it again. No news.
  revoked?: AgentName[];
};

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
    return {
      unread: await this.messageRepository.countUnreadMessages(agent),
      other: (await this.messageRepository.findUntoldAbandonments(agent)).length,
    };
  }

  // Wait's result (ADR 0008): every untold abandonment, and a batch of unread messages within the
  // budget, the batch marked read and the abandonments told; none when the agent has no news. A
  // take marks what it returns, in the same transaction (ADR 0008): the two takes are the only
  // commands here that answer.
  take(waiter: AgentName): Promise<Maybe<NewsDto>> {
    return this.takeMarking(waiter, sizeInResult, async () => {});
  }

  // The same take, which also acknowledges the notes and answers it returns (ADR 0008, amended).
  // Questions and results stay open.
  takeAcknowledging(waiter: AgentName): Promise<Maybe<NewsDto>> {
    return this.takeMarking(waiter, sizeAcknowledgedInResult, async (taken) => {
      const acknowledgedAt = this.clock.now();
      for (const message of taken.filter((each) => each.isNoteOrAnswer())) {
        message.acknowledgeBy(waiter, acknowledgedAt);
        await this.messageRepository.save(message);
      }
    });
  }

  private async takeMarking(
    waiter: AgentName,
    sizeOf: MessageSize,
    afterReading: (taken: Message[]) => Promise<void>,
  ): Promise<Maybe<NewsDto>> {
    const { abandoned, unread } = await this.find(waiter);
    if (unread.length === 0 && abandoned.length === 0) {
      return Maybe.none();
    }
    const frame = {
      messages: [],
      abandoned: abandoned.map(MessageMapper.toSummary),
      unread_left: Number.MAX_SAFE_INTEGER,
    };
    const { taken } = this.batchWithin(unread, frame, sizeOf);
    await this.markRead(waiter, taken);
    await afterReading(taken);
    const toldAt = this.clock.now();
    for (const question of abandoned) {
      question.tellAbandonmentTo(waiter, toldAt);
      await this.messageRepository.save(question);
    }
    return Maybe.some({
      messages: taken.map(MessageMapper.toMessage),
      abandoned: abandoned.map(MessageMapper.toSummary),
      unread_left: await this.messageRepository.countUnreadMessages(waiter),
    });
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
  afterCommit({ sent = [], abandoned = [], revoked = [] }: CommittedChanges): void {
    const told = [
      ...sent.map((message) => message.recipient()),
      ...abandoned.flatMap((question) =>
        question.abandonmentNewsFor().fold(
          () => [],
          (agent) => [agent],
        ),
      ),
    ];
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

  // A question abandoned before it was read is both unread and an untold abandonment: one
  // instance takes both marks.
  private async find(agent: AgentName): Promise<{ abandoned: Message[]; unread: Message[] }> {
    const abandoned = await this.messageRepository.findUntoldAbandonments(agent);
    const unread = await this.messageRepository.findUnreadMessages(agent, batchLimit);
    return {
      abandoned,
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

  private distinct(agents: AgentName[]): AgentName[] {
    return agents.filter(
      (agent, position) => agents.findIndex((other) => other.equals(agent)) === position,
    );
  }
}
