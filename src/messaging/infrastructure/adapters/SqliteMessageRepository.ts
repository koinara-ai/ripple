import type { Database } from 'bun:sqlite';
import { Conversation } from '@/messaging/domain/entities/Conversation';
import {
  type HoldPrimitives,
  Message,
  type MessagePrimitives,
  type QuestionState,
  type RecipientState,
  type Trust,
} from '@/messaging/domain/entities/Message';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import type { KindName } from '@/messaging/domain/value-objects/Kind';
import type { MessageId } from '@/messaging/domain/value-objects/MessageId';
import type { MessageSearch } from '@/messaging/domain/value-objects/MessageSearch';
import { Maybe } from '@/shared/domain/Maybe';

type MessageRow = {
  id: string;
  kind: KindName;
  sender: string;
  recipient: string;
  conversation: string;
  reply_to: string | null;
  sent_at: string;
  state: RecipientState;
  read_at: string | null;
  acknowledged_at: string | null;
  question_state: QuestionState['state'] | null;
  answer: string | null;
  abandon_cause: 'withdrawn' | 'removed' | 'rejected' | null;
  removed_agent: string | null;
  abandonment_told_at: string | null;
  body: string;
  idempotency_key: string | null;
  sent_with: string | null;
  hold_state: HoldPrimitives['state'] | null;
  hold_hook: string | null;
  hold_reason: string | null;
  hold_tells_sender: number | null;
  hooks_run: string | null;
  hold_told_at: string | null;
  rejection_told_at: string | null;
  trust: Trust | null;
  sender_body: string | null;
  rewritten: number | null;
};

// A held or rejected message is hidden from its recipient (ADR 0025). Among an agent's own
// messages, one it did not send is addressed to it, so this reads as "the agent sees it".
const seenByRecipient = "(hold_state is null or hold_state = 'released')";
const seenBy = (agent: string) => `(sender = ${agent} or ${seenByRecipient})`;

// The holds and rejections a sender was not told, as Message.untoldHoldFor judges them: the where
// of the partial index messages_untold_holds, which leaves out a rejected question, told through
// its abandonment.
const untoldHoldOf = `sender = $sender and hold_state is not null
  and ((hold_state = 'rejected' and rejection_told_at is null and kind != 'question')
    or (hold_state != 'rejected' and hold_told_at is null))`;

const columns = `id, kind, sender, recipient, conversation, reply_to, sent_at, state, read_at,
  acknowledged_at, question_state, answer, abandon_cause, removed_agent, abandonment_told_at, body,
  idempotency_key, sent_with, hold_state, hold_hook, hold_reason, hold_tells_sender, hooks_run,
  hold_told_at, rejection_told_at, trust, sender_body, rewritten`;

// The rows keep the order of insertion in `sequence`, which only grows: commit order (ADR 0012).
export class SqliteMessageRepository implements MessageRepository {
  constructor(private readonly database: Database) {}

  async save(message: Message): Promise<void> {
    this.database
      .query(
        `insert into messages (${columns}) values ($id, $kind, $sender, $recipient, $conversation,
           $reply_to, $sent_at, $state, $read_at, $acknowledged_at, $question_state, $answer,
           $abandon_cause, $removed_agent, $abandonment_told_at, $body, $idempotency_key,
           $sent_with, $hold_state, $hold_hook, $hold_reason, $hold_tells_sender, $hooks_run,
           $hold_told_at, $rejection_told_at, $trust, $sender_body, $rewritten)
         on conflict (id) do update set state = excluded.state, read_at = excluded.read_at,
           acknowledged_at = excluded.acknowledged_at, question_state = excluded.question_state,
           answer = excluded.answer, abandon_cause = excluded.abandon_cause,
           removed_agent = excluded.removed_agent,
           abandonment_told_at = excluded.abandonment_told_at, hold_state = excluded.hold_state,
           hold_hook = excluded.hold_hook, hold_reason = excluded.hold_reason,
           hold_tells_sender = excluded.hold_tells_sender, hooks_run = excluded.hooks_run,
           hold_told_at = excluded.hold_told_at, rejection_told_at = excluded.rejection_told_at,
           trust = excluded.trust, body = excluded.body, sender_body = excluded.sender_body,
           rewritten = excluded.rewritten`,
      )
      .run(this.toRow(message.toPrimitives()));
  }

  async findById(id: MessageId): Promise<Maybe<Message>> {
    const row = this.database
      .query<MessageRow, { id: string }>(`select ${columns} from messages where id = $id`)
      .get({ id: id.value });
    return Maybe.fromNullable(row).map((found) => this.toMessage(found));
  }

  async findBySenderAndKey(sender: AgentName, key: IdempotencyKey): Promise<Maybe<Message>> {
    const row = this.database
      .query<MessageRow, { sender: string; key: string }>(
        `select ${columns} from messages where sender = $sender and idempotency_key = $key`,
      )
      .get({ sender: sender.value, key: key.value });
    return Maybe.fromNullable(row).map((found) => this.toMessage(found));
  }

  async findSentWith(first: MessageId): Promise<Message[]> {
    return this.database
      .query<MessageRow, { first: string }>(
        `select ${columns} from messages where sent_with = $first order by sequence`,
      )
      .all({ first: first.value })
      .map((row) => this.toMessage(row));
  }

  async findOpenMessages(
    recipient: AgentName,
    after: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]> {
    return this.database
      .query<MessageRow, { recipient: string; after: string | null; limit: number }>(
        `select ${columns} from messages
         where recipient = $recipient and state != 'acknowledged' and ${seenByRecipient}
           and sequence > coalesce((select sequence from messages where id = $after), 0)
         order by sequence limit $limit`,
      )
      .all({
        recipient: recipient.value,
        after: after.fold(
          () => null,
          (id) => id.value,
        ),
        limit,
      })
      .map((row) => this.toMessage(row));
  }

  async countOpenMessages(recipient: AgentName): Promise<number> {
    const row = this.database
      .query<{ open: number }, { recipient: string }>(
        `select count(*) as open from messages
         where recipient = $recipient and state != 'acknowledged' and ${seenByRecipient}`,
      )
      .get({ recipient: recipient.value });
    return row?.open ?? 0;
  }

  async findUnreadMessages(recipient: AgentName, limit: number): Promise<Message[]> {
    return this.database
      .query<MessageRow, { recipient: string; limit: number }>(
        `select ${columns} from messages
         where recipient = $recipient and state = 'unread' and ${seenByRecipient}
         order by sequence limit $limit`,
      )
      .all({ recipient: recipient.value, limit })
      .map((row) => this.toMessage(row));
  }

  async countUnreadMessages(recipient: AgentName): Promise<number> {
    const row = this.database
      .query<{ unread: number }, { recipient: string }>(
        `select count(*) as unread from messages
         where recipient = $recipient and state = 'unread' and ${seenByRecipient}`,
      )
      .get({ recipient: recipient.value });
    return row?.unread ?? 0;
  }

  async findMessages(after: Maybe<MessageId>, limit: number): Promise<Message[]> {
    return this.database
      .query<MessageRow, { after: string | null; limit: number }>(
        `select ${columns} from messages
         where sequence > coalesce((select sequence from messages where id = $after), 0)
         order by sequence limit $limit`,
      )
      .all({
        after: after.fold(
          // Stryker disable next-line ArrowFunction: bun:sqlite binds undefined as NULL, as null
          () => null,
          (id) => id.value,
        ),
        limit,
      })
      .map((row) => this.toMessage(row));
  }

  async findLatestMessages(limit: number): Promise<Message[]> {
    return this.database
      .query<MessageRow, { limit: number }>(
        `select ${columns} from messages order by sequence desc limit $limit`,
      )
      .all({ limit })
      .map((row) => this.toMessage(row))
      .toReversed();
  }

  async findConversationMessages(
    conversation: MessageId,
    after: Maybe<MessageId>,
    limit: number,
    visibleTo: Maybe<AgentName>,
  ): Promise<Message[]> {
    return this.database
      .query<
        MessageRow,
        { conversation: string; after: string | null; limit: number; viewer: string | null }
      >(
        `select ${columns} from messages
         where conversation = $conversation
           and ($viewer is null or ${seenBy('$viewer')})
           and sequence > coalesce((select sequence from messages where id = $after), 0)
         order by sequence limit $limit`,
      )
      .all({
        conversation: conversation.value,
        after: after.fold(
          () => null,
          (id) => id.value,
        ),
        limit,
        viewer: visibleTo.fold(
          // Stryker disable next-line ArrowFunction: bun:sqlite binds undefined as NULL, as null
          () => null,
          (viewer) => viewer.value,
        ),
      })
      .map((row) => this.toMessage(row));
  }

  // A page of conversations by their latest message, newest first. It walks the agent's messages
  // newest first through its two indexes, as findMatchingMessages does, and stops at a page, so no
  // query sorts or reads the agent's whole history; each conversation is counted in SQL, loading
  // only its first and latest messages. A conversation met below the cursor whose latest message is
  // not below it was listed on an earlier page. A cursor no stored message has lists nothing.
  // shortcut: the walk passes every message of the conversations it lists, so a page behind one
  // long, busy conversation is slower; a table of each conversation's latest message would not be.
  async findConversations(
    agent: AgentName,
    before: Maybe<MessageId>,
    limit: number,
  ): Promise<Conversation[]> {
    const cursor = before.fold(
      () => Number.MAX_SAFE_INTEGER,
      (id) =>
        this.database
          .query<{ sequence: number }, { id: string }>(
            'select sequence from messages where id = $id',
          )
          .get({ id: id.value })?.sequence ?? 0,
    );
    const selectBy = (column: 'sender' | 'recipient') =>
      `select sequence, conversation from messages where ${column} = $agent and sequence < $cursor
       ${column === 'recipient' ? `and ${seenByRecipient}` : ''}`;
    const walk = this.database
      .query<{ conversation: string }, { agent: string; cursor: number }>(
        `${selectBy('sender')} union all ${selectBy('recipient')} order by sequence desc`,
      )
      .iterate({ agent: agent.value, cursor });
    const seen = new Set<string>();
    const page: Conversation[] = [];
    for (const { conversation } of walk) {
      if (!seen.has(conversation)) {
        seen.add(conversation);
        const latest = this.latestIn(conversation, agent);
        if (latest.sequence < cursor) {
          page.push(
            ...this.summaryOf(latest, agent).fold(
              () => [],
              (summary) => [summary],
            ),
          );
        }
      }
      if (page.length === limit) {
        break;
      }
    }
    return page;
  }

  private latestIn(conversation: string, agent: AgentName): MessageRow & { sequence: number } {
    const latest = this.database
      .query<MessageRow & { sequence: number }, { conversation: string; agent: string }>(
        `select sequence, ${columns} from messages
         where conversation = $conversation and ${seenBy('$agent')}
         order by sequence desc limit 1`,
      )
      .get({ conversation, agent: agent.value });
    // Stryker disable next-line ConditionalExpression,BlockStatement: unreachable, the walk read a message of it
    if (latest === null) {
      // Stryker disable next-line all: unreachable, as above
      throw new Error(`Conversation ${conversation} has no message`);
    }
    return latest;
  }

  // The counts come from one pass over the conversation's own index, in a subquery whose aggregate
  // always gives one row. They restate Message.isOpenFor and isResult, as countOpenMessages does.
  // None when the agent cannot see the conversation's first message, which names it (ADR 0025).
  private summaryOf(latest: MessageRow, agent: AgentName): Maybe<Conversation> {
    const first = this.database
      .query<
        MessageRow & {
          count: number;
          recipient_open: number;
          sender_open: number;
          results: number;
        },
        { id: string; agent: string }
      >(
        `select ${columns}, count, recipient_open, sender_open, results
         from messages, (
           select count(*) as count,
             count(*) filter (where state != 'acknowledged' and recipient = first_recipient)
               as recipient_open,
             count(*) filter (where state != 'acknowledged' and recipient != first_recipient)
               as sender_open,
             count(*) filter (where kind = 'result') as results
           from messages, (select recipient as first_recipient from messages where id = $id)
           where conversation = $id and ${seenBy('$agent')}
         )
         where id = $id and ${seenBy('$agent')}`,
      )
      .get({ id: latest.conversation, agent: agent.value });
    return Maybe.fromNullable(first).map((found) =>
      Conversation.summarize({
        first: this.toMessage(found),
        latest: this.toMessage(latest),
        count: found.count,
        openForFirstRecipient: found.recipient_open,
        openForFirstSender: found.sender_open,
        hasResult: found.results > 0,
      }),
    );
  }

  // SQL narrows by agent, sender, kind and cursor; the search's own rule then judges each body, as
  // SQLite folds only ASCII case (ADR 0027). Two selects, one per index, merge newest first without
  // a sort, so rows stream and the scan stops at the limit. No row is in both: Message.send and
  // sendAlsoTo refuse a message to its own sender, and a reply goes to the sender of the message it
  // replies to. The cursor clause is written only when a cursor is given, so each index seeks to it;
  // a cursor no stored message has makes its sequence null, and nothing comes before it.
  async findMatchingMessages(
    search: MessageSearch,
    before: Maybe<MessageId>,
    limit: number,
  ): Promise<Message[]> {
    const beforeCursor = before.fold(
      () => '',
      () => 'and sequence < (select sequence from messages where id = $before)',
    );
    const selectBy = (column: 'sender' | 'recipient') =>
      `select sequence, ${columns} from messages
       where ${column} = $agent
         and ($sender is null or sender = $sender)
         and ($kind is null or kind = $kind)
         ${beforeCursor}`;
    const rows = this.database
      .query<
        MessageRow,
        { agent: string; sender: string | null; kind: string | null; before?: string }
      >(`${selectBy('sender')} union all ${selectBy('recipient')} order by sequence desc`)
      .iterate({
        agent: search.agent.value,
        sender: search.sender.fold(
          () => null,
          (sender) => sender.value,
        ),
        kind: search.kind.fold(
          () => null,
          (kind) => kind.value,
        ),
        ...before.fold(
          () => ({}),
          (id) => ({ before: id.value }),
        ),
      });
    return Iterator.from(rows)
      .map((row) => this.toMessage(row))
      .filter((message) => search.matches(message))
      .take(limit)
      .toArray();
  }

  async findPendingQuestions(agent: AgentName): Promise<Message[]> {
    return this.database
      .query<MessageRow, { agent: string }>(
        `select ${columns} from messages
         where question_state = 'pending' and (sender = $agent or recipient = $agent)
         order by sequence`,
      )
      .all({ agent: agent.value })
      .map((row) => this.toMessage(row));
  }

  // The agent told of an abandonment is the one that did not cause it: the agent asked when its
  // asker withdrew the question, the agent of the question that was not removed (ADR 0008), or
  // the asker of a question the operator rejected (ADR 0025).
  async findUntoldAbandonments(agent: AgentName): Promise<Message[]> {
    return this.database
      .query<MessageRow, { agent: string }>(
        `select ${columns} from messages
         where question_state = 'abandoned' and abandonment_told_at is null
           and ${seenBy('$agent')}
           and ((abandon_cause = 'withdrawn' and recipient = $agent)
             or (abandon_cause = 'rejected' and sender = $agent)
             or (abandon_cause = 'removed' and removed_agent != $agent
               and (sender = $agent or recipient = $agent)))
         order by sequence`,
      )
      .all({ agent: agent.value })
      .map((row) => this.toMessage(row));
  }

  // Through the partial index of held messages, seeking past the cursor.
  async findHeld(after: Maybe<MessageId>, limit: number): Promise<Message[]> {
    return this.database
      .query<MessageRow, { after: string | null; limit: number }>(
        `select ${columns} from messages
         where hold_state = 'held'
           and sequence > coalesce((select sequence from messages where id = $after), 0)
         order by sequence limit $limit`,
      )
      .all({
        after: after.fold(
          // Stryker disable next-line ArrowFunction: bun:sqlite binds undefined as NULL, as null
          () => null,
          (id) => id.value,
        ),
        limit,
      })
      .map((row) => this.toMessage(row));
  }

  // shortcut: no index covers both states, so a page scans the messages after the cursor in
  // commit order; add a partial index once an operator's store makes the command slow.
  async findWaiting(after: Maybe<MessageId>, limit: number): Promise<Message[]> {
    return this.database
      .query<MessageRow, { after: string | null; limit: number }>(
        `select ${columns} from messages
         where (hold_state = 'held' or question_state = 'pending')
           and sequence > coalesce((select sequence from messages where id = $after), 0)
         order by sequence limit $limit`,
      )
      .all({
        after: after.fold(
          // Stryker disable next-line ArrowFunction: bun:sqlite binds undefined as NULL, as null
          () => null,
          (id) => id.value,
        ),
        limit,
      })
      .map((row) => this.toMessage(row));
  }

  // Through the recipient's index: removal, the only reader, is rare.
  async findHeldFor(recipient: AgentName): Promise<Message[]> {
    return this.database
      .query<MessageRow, { recipient: string }>(
        `select ${columns} from messages
         where hold_state = 'held' and recipient = $recipient
         order by sequence`,
      )
      .all({ recipient: recipient.value })
      .map((row) => this.toMessage(row));
  }

  // Its where repeats the partial index's, so the read walks only the untold holds.
  async findUntoldHolds(sender: AgentName, limit: number): Promise<Message[]> {
    return this.database
      .query<MessageRow, { sender: string; limit: number }>(
        `select ${columns} from messages where ${untoldHoldOf} order by sequence limit $limit`,
      )
      .all({ sender: sender.value, limit })
      .map((row) => this.toMessage(row));
  }

  async countUntoldHolds(sender: AgentName): Promise<number> {
    const row = this.database
      .query<{ count: number }, { sender: string }>(
        `select count(*) as count from messages where ${untoldHoldOf}`,
      )
      .get({ sender: sender.value });
    // Stryker disable next-line OptionalChaining: a count(*) query always gives one row
    return row?.count ?? 0;
  }

  // One range of the pair's index per direction, so the count never scans the table.
  async countMessagesBetween(one: AgentName, other: AgentName, since: Date): Promise<number> {
    const row = this.database
      .query<{ count: number }, { one: string; other: string; since: string }>(
        `select
           (select count(*) from messages
             where sender = $one and recipient = $other and sent_at >= $since)
           + (select count(*) from messages
             where sender = $other and recipient = $one and sent_at >= $since) as count`,
      )
      .get({ one: one.value, other: other.value, since: since.toISOString() });
    // Stryker disable next-line OptionalChaining: a count(*) query always gives one row
    return row?.count ?? 0;
  }

  private holdColumnsOf(hold: HoldPrimitives | undefined) {
    return hold === undefined
      ? {
          hold_state: null,
          hold_hook: null,
          hold_reason: null,
          hold_tells_sender: null,
          hooks_run: null,
          hold_told_at: null,
          rejection_told_at: null,
        }
      : {
          hold_state: hold.state,
          hold_hook: hold.hook,
          hold_reason: hold.reason,
          hold_tells_sender: Number(hold.tellSender),
          hooks_run: JSON.stringify(hold.hooksRun),
          hold_told_at: hold.heldToldAt ?? null,
          rejection_told_at: hold.rejectionToldAt ?? null,
        };
  }

  private toRow(primitives: MessagePrimitives): MessageRow {
    const { question, hold } = primitives;
    return {
      id: primitives.id,
      kind: primitives.kind,
      sender: primitives.sender,
      recipient: primitives.recipient,
      conversation: primitives.conversation,
      reply_to: primitives.replyTo ?? null,
      sent_at: primitives.sentAt,
      state: primitives.state,
      read_at: primitives.readAt ?? null,
      acknowledged_at: primitives.acknowledgedAt ?? null,
      question_state: question?.state ?? null,
      // A pending question keeps its held answer in the same column (ADR 0025).
      answer: question?.state === 'answered' ? question.answer : (primitives.heldAnswer ?? null),
      abandon_cause: question?.state === 'abandoned' ? question.cause : null,
      removed_agent:
        question?.state === 'abandoned' && question.cause === 'removed' ? question.removed : null,
      abandonment_told_at: primitives.abandonmentToldAt ?? null,
      body: primitives.body,
      idempotency_key: primitives.idempotencyKey ?? null,
      sent_with: primitives.sentWith ?? null,
      ...this.holdColumnsOf(hold),
      trust: primitives.trust ?? null,
      sender_body: primitives.senderBody ?? null,
      rewritten: primitives.rewritten ? 1 : null,
    };
  }

  private toMessage(row: MessageRow): Message {
    return Message.fromPrimitives({
      id: row.id,
      kind: row.kind,
      sender: row.sender,
      recipient: row.recipient,
      conversation: row.conversation,
      ...(row.reply_to === null ? {} : { replyTo: row.reply_to }),
      sentAt: row.sent_at,
      state: row.state,
      ...(row.read_at === null ? {} : { readAt: row.read_at }),
      ...(row.acknowledged_at === null ? {} : { acknowledgedAt: row.acknowledged_at }),
      ...this.questionOf(row).fold(
        () => ({}),
        (question) => ({ question }),
      ),
      ...(row.abandonment_told_at === null ? {} : { abandonmentToldAt: row.abandonment_told_at }),
      // Stryker disable next-line ConditionalExpression: a pending question's null answer reads back as no held answer
      ...(row.question_state === 'pending' && row.answer !== null
        ? { heldAnswer: row.answer }
        : {}),
      ...this.holdOf(row).fold(
        // Stryker disable next-line ArrowFunction: spreading undefined adds no key, as {} does
        () => ({}),
        (hold) => ({ hold }),
      ),
      // Stryker disable next-line ConditionalExpression: Message.fromPrimitives reads a null trust as none
      ...(row.trust === null ? {} : { trust: row.trust }),
      body: row.body,
      // Stryker disable next-line ConditionalExpression: Message.fromPrimitives reads a null sender copy as none
      ...(row.sender_body === null ? {} : { senderBody: row.sender_body }),
      ...(row.idempotency_key === null ? {} : { idempotencyKey: row.idempotency_key }),
      ...(row.rewritten === 1 ? { rewritten: true } : {}),
      ...(row.sent_with === null ? {} : { sentWith: row.sent_with }),
    });
  }

  private holdOf(row: MessageRow): Maybe<HoldPrimitives> {
    const { hold_state, hold_hook, hold_reason, hold_tells_sender, hooks_run } = row;
    if (hold_state === null) {
      return Maybe.none();
    }
    if (
      hold_hook === null ||
      hold_reason === null ||
      hold_tells_sender === null ||
      hooks_run === null
    ) {
      throw new Error(`The stored hold of message ${row.id} is incomplete`);
    }
    return Maybe.some({
      state: hold_state,
      hook: hold_hook,
      reason: hold_reason,
      tellSender: hold_tells_sender === 1,
      hooksRun: JSON.parse(hooks_run),
      // Stryker disable next-line ConditionalExpression: Message.fromPrimitives reads a null told time as none
      ...(row.hold_told_at === null ? {} : { heldToldAt: row.hold_told_at }),
      // Stryker disable next-line ConditionalExpression: Message.fromPrimitives reads a null told time as none
      ...(row.rejection_told_at === null ? {} : { rejectionToldAt: row.rejection_told_at }),
    });
  }

  private questionOf(row: MessageRow): Maybe<QuestionState> {
    if (row.question_state === null) {
      return Maybe.none();
    }
    if (row.question_state === 'pending') {
      return Maybe.some({ state: 'pending' });
    }
    if (row.question_state === 'answered' && row.answer !== null) {
      return Maybe.some({ state: 'answered', answer: row.answer });
    }
    if (row.question_state === 'abandoned' && row.abandon_cause === 'withdrawn') {
      return Maybe.some({ state: 'abandoned', cause: 'withdrawn' });
    }
    // Stryker disable next-line ConditionalExpression: only an abandoned question has an abandon cause
    if (row.question_state === 'abandoned' && row.abandon_cause === 'rejected') {
      return Maybe.some({ state: 'abandoned', cause: 'rejected' });
    }
    if (
      row.question_state === 'abandoned' &&
      row.abandon_cause === 'removed' &&
      row.removed_agent !== null
    ) {
      return Maybe.some({ state: 'abandoned', cause: 'removed', removed: row.removed_agent });
    }
    throw new Error(`The stored question state of message ${row.id} is incomplete`);
  }
}
