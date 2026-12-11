import type { Message } from '@/messaging/domain/entities/Message';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { batchLimit, resultLimit, takeBatch } from '@/messaging/domain/services/unreadBatch';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { AgentToken } from '@/messaging/domain/value-objects/AgentToken';
import { WaitTimeout } from '@/messaging/domain/value-objects/WaitTimeout';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import { MessageMapper } from './MessageMapper';
import type { MessageSummaryDto } from './MessageSummaryDto';
import type { NewsDto } from './NewsDto';
import type { NewsSignal } from './ports/NewsSignal';
import type { WaitForNewsRequest } from './WaitForNewsRequest';

// The budget is measured on the result's text, its compact JSON (ADR 0017). unread_left gets the
// most room it can ever take, and each message or summary takes its JSON and a separating comma.
const roomForNews =
  resultLimit -
  JSON.stringify({ messages: [], abandoned: [], unread_left: Number.MAX_SAFE_INTEGER }).length;

const sizeInResult = (shape: object): number => JSON.stringify(shape).length + 1;

const sizeOfMessage = (message: Message): number => sizeInResult(MessageMapper.toMessage(message));

const sizeOfAll = (summaries: MessageSummaryDto[]): number =>
  summaries.reduce((size, summary) => size + sizeInResult(summary), 0);

const noNews = (): NewsDto => ({ messages: [], abandoned: [], unread_left: 0 });

type Watch = { waiter: AgentName; tokenHash: string; deadline: Date; abort: AbortSignal };

// A wait reads the store, never an event queue: each raise of its signal sends it back to read,
// and the first wait to commit takes the batch (ADR 0008).
export class WaitForNewsUseCase {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly messageRepository: MessageRepository,
    private readonly newsSignal: NewsSignal,
    private readonly transaction: Transaction,
    private readonly clock: Clock,
  ) {}

  async execute(request: WaitForNewsRequest, abort: AbortSignal): Promise<NewsDto> {
    const timeout = Maybe.fromNullable(request.timeoutSeconds).fold(
      WaitTimeout.byDefault,
      WaitTimeout.create,
    );
    // Once the wait returns, its last subscription ends too, so the agent no longer counts as
    // waiting and a later notification can reach it (ADR 0009).
    const done = new AbortController();
    try {
      return await this.waitForNews({
        waiter: AgentName.create(request.waiter),
        tokenHash: await AgentToken.create(request.token).hash(),
        deadline: timeout.deadlineFrom(this.clock.now()),
        abort: AbortSignal.any([abort, done.signal]),
      });
    } finally {
      done.abort();
    }
  }

  // It subscribes before it reads, so a raise between the two is not lost.
  private async waitForNews(watch: Watch): Promise<NewsDto> {
    const signalled = this.newsSignal.next(watch.waiter, watch.deadline, watch.abort);
    const news = await this.transaction.run(() => this.takeNews(watch));
    if (news.isSome()) {
      return news.getOrThrow();
    }
    return (await signalled) === 'raised' ? this.waitForNews(watch) : noNews();
  }

  // Messages are marked read only in the transaction that builds a result for a client still
  // there, so a client that cancelled or disconnected changes nothing (ADR 0008).
  private async takeNews(watch: Watch): Promise<Maybe<NewsDto>> {
    if (watch.abort.aborted) {
      return Maybe.none();
    }
    await this.checkToken(watch);
    const { abandoned, unread } = await this.findNews(watch.waiter);
    if (unread.length === 0 && abandoned.length === 0) {
      return Maybe.none();
    }
    const room = roomForNews - sizeOfAll(abandoned.map(MessageMapper.toSummary));
    const { taken } = takeBatch(unread, room, sizeOfMessage);
    await this.markReadAndTold(watch.waiter, taken, abandoned);
    return Maybe.some({
      messages: taken.map(MessageMapper.toMessage),
      abandoned: abandoned.map(MessageMapper.toSummary),
      unread_left: await this.messageRepository.countUnreadMessages(watch.waiter),
    });
  }

  // A wait outlives the authentication of its request, so each read checks that the token the
  // call came with is still its agent's: an old token stops receiving content at once (ADR 0002).
  private async checkToken({ waiter, tokenHash }: Watch): Promise<void> {
    const agent = await this.agentRepository.findByName(waiter);
    agent.fold(
      () => {
        throw AgentToken.refusal();
      },
      (found) => found.checkToken(tokenHash),
    );
  }

  // A question abandoned before it was read is both unread and an untold abandonment: one
  // instance takes both marks.
  private async findNews(waiter: AgentName): Promise<{ abandoned: Message[]; unread: Message[] }> {
    const abandoned = await this.messageRepository.findUntoldAbandonments(waiter);
    const unread = await this.messageRepository.findUnreadMessages(waiter, batchLimit);
    return {
      abandoned,
      unread: unread.map(
        (message) => abandoned.find((question) => question.id.equals(message.id)) ?? message,
      ),
    };
  }

  private async markReadAndTold(
    waiter: AgentName,
    taken: Message[],
    abandoned: Message[],
  ): Promise<void> {
    const now = this.clock.now();
    for (const message of taken) {
      message.readBy(waiter, now);
      await this.messageRepository.save(message);
    }
    for (const question of abandoned) {
      question.tellAbandonmentTo(waiter, now);
      await this.messageRepository.save(question);
    }
  }
}
