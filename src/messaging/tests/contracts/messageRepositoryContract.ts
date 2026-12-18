import { expect, it } from 'bun:test';
import type { Conversation } from '@/messaging/domain/entities/Conversation';
import { Message } from '@/messaging/domain/entities/Message';
import { Send } from '@/messaging/domain/entities/Send';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { IdempotencyKey } from '@/messaging/domain/value-objects/IdempotencyKey';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { MessageSearch } from '@/messaging/domain/value-objects/MessageSearch';
import { SearchText } from '@/messaging/domain/value-objects/SearchText';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';

const builder = AgentName.create('builder-1');

const acknowledged = (message: Message) =>
  Message.fromPrimitives({ ...message.toPrimitives(), state: 'acknowledged' });

const read = (message: Message) =>
  Message.fromPrimitives({
    ...message.toPrimitives(),
    state: 'read',
    readAt: '2026-12-11T09:31:00.000Z',
  });

const bodiesOf = (messages: Message[]) => messages.map((message) => message.toPrimitives().body);

const replyFrom = (message: Message, replier: string, body: string) =>
  message.reply({
    replier: AgentName.create(replier),
    kind: Kind.create('note'),
    ...delivered(Body.create(body)),
    sentAt: new Date('2026-12-11T09:31:00.000Z'),
    idempotencyKey: Maybe.none(),
  });

const outlineOf = (conversation: Conversation) => [
  conversation.first().toPrimitives().body,
  conversation.latest().toPrimitives().body,
  conversation.count(),
];

const noteTo = (recipient: string, body = 'Build the parser.') =>
  Message.send({
    sender: AgentName.create('coordinator'),
    recipient: AgentName.create(recipient),
    kind: Kind.createForFirstMessage('note'),
    ...delivered(Body.create(body)),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

const question = (sender: string, recipient: string, body: string) =>
  Message.send({
    sender: AgentName.create(sender),
    recipient: AgentName.create(recipient),
    kind: Kind.createForFirstMessage('question'),
    ...delivered(Body.create(body)),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

// A note from the coordinator under a hold in the given state.
const heldTo = (recipient: string, state: 'held' | 'released' | 'rejected') =>
  Message.fromPrimitives({
    ...noteTo(recipient).toPrimitives(),
    hold: { state, hook: 'loop-guard', reason: 'Loop.', tellSender: true, hooksRun: [] },
  });

const withdrawn = (asked: Message) => {
  asked.withdrawBy(AgentName.create('coordinator'));
  return asked;
};

// The answer is stored before the question that names it, as replying does.
const answerAndSave = async (repository: MessageRepository, asked: Message) => {
  const answer = asked.reply({
    replier: AgentName.create('builder-1'),
    kind: Kind.create('answer'),
    ...delivered(Body.create('The fast one.')),
    sentAt: new Date('2026-12-11T09:31:00.000Z'),
    idempotencyKey: Maybe.none(),
  });
  asked.settleBy(answer);
  await repository.save(answer);
  await repository.save(asked);
};

const searchFor = (text: string) =>
  MessageSearch.create({
    agent: builder,
    text: Maybe.some(SearchText.create(text)),
    sender: Maybe.none(),
    kind: Maybe.none(),
  });

// What every MessageRepository answers, run against each implementation by its own suite: the
// reference one and the SQLite adapter. A case added here runs against both.
export const messageRepositoryContract = (create: () => Promise<MessageRepository>) => {
  it('finds a saved message by its id, and nothing for an id it never saved', async () => {
    const repository = await create();
    const message = noteTo('builder-1');
    await repository.save(message);

    const [found, unknown] = await Promise.all([
      repository.findById(message.id),
      repository.findById(MessageId.generate()),
    ]);

    expect(found.getOrThrow().toPrimitives()).toEqual(message.toPrimitives());
    expect(unknown.isNone()).toBe(true);
  });

  it("lists a recipient's open messages in commit order, leaving out acknowledged and others'", async () => {
    const repository = await create();
    const messages = [
      noteTo('builder-1', 'first'),
      noteTo('builder-2', 'not yours'),
      acknowledged(noteTo('builder-1', 'handled')),
      noteTo('builder-1', 'second'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const open = await repository.findOpenMessages(builder, Maybe.none(), 100);

    expect(bodiesOf(open)).toEqual(['first', 'second']);
  });

  it('lists at most the given number, starting after a given message of any agent', async () => {
    const repository = await create();
    const messages = [
      noteTo('builder-1', 'first'),
      noteTo('builder-2', 'cursor'),
      noteTo('builder-1', 'second'),
      noteTo('builder-1', 'third'),
      noteTo('builder-1', 'fourth'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    const after = Maybe.some(messages[1]?.id ?? MessageId.generate());

    const [firstPage, nextPage] = await Promise.all([
      repository.findOpenMessages(builder, Maybe.none(), 2),
      repository.findOpenMessages(builder, after, 2),
    ]);

    expect(bodiesOf(firstPage)).toEqual(['first', 'second']);
    expect(bodiesOf(nextPage)).toEqual(['second', 'third']);
  });

  it('replaces the state of a message saved again, keeping its place in commit order', async () => {
    const repository = await create();
    const [first, second] = [noteTo('builder-1', 'first'), noteTo('builder-1', 'second')];
    await repository.save(first);
    await repository.save(second);
    const read = Message.fromPrimitives({
      ...first.toPrimitives(),
      state: 'read',
      readAt: '2026-12-11T09:31:00.000Z',
    });

    await repository.save(read);

    const open = await repository.findOpenMessages(builder, Maybe.none(), 100);
    expect(open.map((message) => message.toPrimitives())).toEqual([
      read.toPrimitives(),
      second.toPrimitives(),
    ]);
  });

  it.each([
    ['body', { body: 'Released [redacted].' }],
    ['trust', { trust: 'untrusted' }],
    ['sender copy', { senderBody: 'As sent.' }],
    ['rewrite mark', { rewritten: true }],
  ] as const)('saves an update of the %s of a stored message', async (_field, update) => {
    const repository = await create();
    const held = heldTo('builder-1', 'held');
    await repository.save(held);
    const updated = Message.fromPrimitives({ ...held.toPrimitives(), ...update });

    await repository.save(updated);

    const found = await repository.findById(held.id);
    expect(found.map((message) => message.toPrimitives())).toEqual(
      Maybe.some(updated.toPrimitives()),
    );
  });

  it("counts a recipient's open messages", async () => {
    const repository = await create();
    const messages = [
      noteTo('builder-1'),
      noteTo('builder-2'),
      acknowledged(noteTo('builder-1')),
      noteTo('builder-1'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const open = await repository.countOpenMessages(builder);

    expect(open).toBe(2);
  });

  it('finds a message by its sender and idempotency key, and only for that sender', async () => {
    const repository = await create();
    const keyed = Message.send({
      sender: AgentName.create('coordinator'),
      recipient: builder,
      kind: Kind.createForFirstMessage('question'),
      ...delivered(Body.create('Which parser?')),
      sentAt: new Date('2026-12-11T09:30:12.345Z'),
      idempotencyKey: Maybe.some(IdempotencyKey.create('q-1')),
    });
    await repository.save(keyed);

    const [found, otherSender, otherKey] = await Promise.all([
      repository.findBySenderAndKey(AgentName.create('coordinator'), IdempotencyKey.create('q-1')),
      repository.findBySenderAndKey(builder, IdempotencyKey.create('q-1')),
      repository.findBySenderAndKey(AgentName.create('coordinator'), IdempotencyKey.create('q-2')),
    ]);

    expect(found.getOrThrow().toPrimitives()).toEqual(keyed.toPrimitives());
    expect(otherSender.isNone()).toBe(true);
    expect(otherKey.isNone()).toBe(true);
  });

  it('finds the later messages of a send by its first message, in commit order and still linked after a later one is saved again, and none for a message sent alone or a later one', async () => {
    const repository = await create();
    const send = Send.create({
      sender: AgentName.create('coordinator'),
      deliveries: [
        {
          recipient: AgentName.create('builder-1'),
          ...delivered(Body.create('Build the parser.')),
        },
        {
          recipient: AgentName.create('builder-2'),
          ...delivered(Body.create('Build the parser.')),
        },
        {
          recipient: AgentName.create('builder-3'),
          ...delivered(Body.create('Build the parser.')),
        },
      ],
      kind: Kind.createForFirstMessage('note'),
      sentAt: new Date('2026-12-11T09:30:12.345Z'),
      idempotencyKey: Maybe.some(IdempotencyKey.create('n-1')),
    });
    const [first, second, ...others] = send.messages();
    if (second === undefined) {
      throw new Error('The send has later messages.');
    }
    const alone = noteTo('builder-2');
    for (const message of [...send.messages(), alone]) {
      await repository.save(message);
    }
    second.readBy(AgentName.create('builder-2'), new Date('2026-12-11T09:31:00.000Z'));
    await repository.save(second);

    const [ofTheSend, ofAlone, ofLater] = await Promise.all([
      repository.findSentWith(first.id),
      repository.findSentWith(alone.id),
      repository.findSentWith(second.id),
    ]);

    expect(ofTheSend.map((message) => message.toPrimitives())).toEqual(
      [second, ...others].map((message) => message.toPrimitives()),
    );
    expect(ofTheSend.map((message) => message.toPrimitives())).toMatchObject([
      { state: 'read', sentWith: first.id.value },
      { state: 'unread', sentWith: first.id.value },
    ]);
    expect(ofAlone).toEqual([]);
    expect(ofLater).toEqual([]);
  });

  it("lists a recipient's oldest unread messages in commit order, at most the given number", async () => {
    const repository = await create();
    const messages = [
      read(noteTo('builder-1', 'already read')),
      noteTo('builder-1', 'first'),
      noteTo('builder-2', 'not yours'),
      acknowledged(noteTo('builder-1', 'handled')),
      noteTo('builder-1', 'second'),
      noteTo('builder-1', 'third'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const unread = await repository.findUnreadMessages(builder, 2);

    expect(bodiesOf(unread)).toEqual(['first', 'second']);
  });

  it("counts a recipient's unread messages", async () => {
    const repository = await create();
    const messages = [
      read(noteTo('builder-1')),
      noteTo('builder-1'),
      noteTo('builder-2'),
      acknowledged(noteTo('builder-1')),
      noteTo('builder-1'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const unread = await repository.countUnreadMessages(builder);

    expect(unread).toBe(2);
  });

  it('lists the messages of one conversation in commit order, at most the given number, after a given message', async () => {
    const repository = await create();
    const handover = noteTo('builder-1', 'handover');
    const other = noteTo('builder-1', 'another conversation');
    const question = replyFrom(handover, 'builder-1', 'question');
    const answer = replyFrom(question, 'coordinator', 'answer');
    const result = replyFrom(handover, 'builder-1', 'result');
    for (const message of [handover, other, question, answer, result]) {
      await repository.save(message);
    }

    const [firstPage, nextPage] = await Promise.all([
      repository.findConversationMessages(handover.id, Maybe.none(), 3, Maybe.none()),
      repository.findConversationMessages(handover.id, Maybe.some(question.id), 3, Maybe.none()),
    ]);

    expect(bodiesOf(firstPage)).toEqual(['handover', 'question', 'answer']);
    expect(bodiesOf(nextPage)).toEqual(['answer', 'result']);
  });

  it('lists the messages of every agent in commit order, at most the given number, from the first or after a given message', async () => {
    const repository = await create();
    const handover = noteTo('builder-1', 'handover');
    const other = noteTo('builder-2', 'to another agent');
    const asked = question('builder-1', 'builder-2', 'between builders');
    const reply = replyFrom(handover, 'builder-1', 'reply');
    for (const message of [handover, other, asked, reply]) {
      await repository.save(message);
    }
    await repository.save(read(handover));

    const [firstPage, nextPage] = await Promise.all([
      repository.findMessages(Maybe.none(), 3),
      repository.findMessages(Maybe.some(other.id), 3),
    ]);

    expect(bodiesOf(firstPage)).toEqual(['handover', 'to another agent', 'between builders']);
    expect(bodiesOf(nextPage)).toEqual(['between builders', 'reply']);
  });

  it('lists the latest messages of every agent, at most the given number, oldest first', async () => {
    const repository = await create();
    const handover = noteTo('builder-1', 'handover');
    const messages = [
      handover,
      noteTo('builder-2', 'to another agent'),
      question('builder-1', 'builder-2', 'between builders'),
      replyFrom(handover, 'builder-1', 'reply'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    await repository.save(read(handover));

    const [latest, all] = await Promise.all([
      repository.findLatestMessages(3),
      repository.findLatestMessages(10),
    ]);

    expect(bodiesOf(latest)).toEqual(['to another agent', 'between builders', 'reply']);
    expect(bodiesOf(all)).toEqual(['handover', 'to another agent', 'between builders', 'reply']);
  });

  it('lists no message after the newest one', async () => {
    const repository = await create();
    const newest = noteTo('builder-1', 'newest');
    await repository.save(noteTo('builder-2', 'older'));
    await repository.save(newest);

    const after = await repository.findMessages(Maybe.some(newest.id), 10);

    expect(after).toEqual([]);
  });

  it('lists no latest message from an empty store', async () => {
    const repository = await create();

    const latest = await repository.findLatestMessages(10);

    expect(latest).toEqual([]);
  });

  it("lists an agent's conversations with all their messages, latest activity first, at most the given number", async () => {
    const repository = await create();
    const older = noteTo('builder-1', 'older');
    const others = noteTo('builder-2', 'not yours');
    const newer = noteTo('builder-1', 'newer');
    const reply = replyFrom(older, 'builder-1', 'reply to older');
    const latest = noteTo('builder-1', 'latest');
    for (const message of [older, others, newer, reply, latest]) {
      await repository.save(message);
    }

    const conversations = await repository.findConversations(builder, Maybe.none(), 2);

    expect(conversations.map(outlineOf)).toEqual([
      ['latest', 'latest', 1],
      ['older', 'reply to older', 2],
    ]);
  });

  it('lists a conversation the agent only sent in', async () => {
    const repository = await create();
    await repository.save(question('builder-1', 'coordinator', 'Which parser?'));

    const conversations = await repository.findConversations(builder, Maybe.none(), 10);

    expect(conversations.map(outlineOf)).toEqual([['Which parser?', 'Which parser?', 1]]);
  });

  it('lists only the conversations whose latest message was committed before a given message', async () => {
    const repository = await create();
    const older = noteTo('builder-1', 'older');
    const newer = noteTo('builder-1', 'newer');
    const reply = replyFrom(older, 'builder-1', 'reply to older');
    const latest = noteTo('builder-1', 'latest');
    for (const message of [older, newer, reply, latest]) {
      await repository.save(message);
    }

    const conversations = await repository.findConversations(builder, Maybe.some(reply.id), 10);

    expect(conversations.map(outlineOf)).toEqual([['newer', 'newer', 1]]);
  });

  it('lists no conversation again whose latest message came after the given message', async () => {
    const repository = await create();
    const older = noteTo('builder-1', 'older');
    const middle = noteTo('builder-1', 'middle');
    const newer = noteTo('builder-1', 'newer');
    for (const message of [older, middle, newer, replyFrom(older, 'builder-1', 'reply')]) {
      await repository.save(message);
    }

    const conversations = await repository.findConversations(builder, Maybe.some(newer.id), 10);

    expect(conversations.map(outlineOf)).toEqual([['middle', 'middle', 1]]);
  });

  it("counts a conversation's open messages for each of its agents, and tells of a result", async () => {
    const repository = await create();
    const handover = noteTo('builder-1', 'handover');
    const result = handover.reply({
      replier: builder,
      kind: Kind.create('result'),
      ...delivered(Body.create('Done.')),
      sentAt: new Date('2026-12-11T09:31:00.000Z'),
      idempotencyKey: Maybe.none(),
    });
    const thanks = replyFrom(result, 'coordinator', 'thanks');
    const messages = [noteTo('builder-1', 'no result'), handover, result, thanks];
    for (const message of [...messages, replyFrom(result, 'coordinator', 'more')]) {
      await repository.save(message);
    }
    await repository.save(acknowledged(thanks));

    const conversations = await repository.findConversations(builder, Maybe.none(), 10);

    expect(
      conversations.map((conversation) => [
        conversation.count(),
        conversation.countOpenFor(builder),
        conversation.countOpenFor(AgentName.create('coordinator')),
        conversation.hasResult(),
      ]),
    ).toEqual([
      [4, 2, 1, true],
      [1, 1, 0, false],
    ]);
  });

  it('lists no conversation before a message never stored', async () => {
    const repository = await create();
    await repository.save(noteTo('builder-1'));

    const conversations = await repository.findConversations(
      builder,
      Maybe.some(noteTo('builder-1').id),
      10,
    );

    expect(conversations).toEqual([]);
  });

  it('lists the pending questions an agent asked or was asked, in commit order', async () => {
    const repository = await create();
    const answered = question('coordinator', 'builder-1', 'answered');
    const messages = [
      question('coordinator', 'builder-1', 'asked of builder'),
      noteTo('builder-1', 'a note'),
      question('coordinator', 'builder-2', 'not builder'),
      question('builder-1', 'coordinator', 'asked by builder'),
      answered,
      withdrawn(question('coordinator', 'builder-1', 'withdrawn')),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    await answerAndSave(repository, answered);

    const pending = await repository.findPendingQuestions(builder);

    expect(bodiesOf(pending)).toEqual(['asked of builder', 'asked by builder']);
  });

  it('lists the abandonments an agent did not cause and was not told of, in commit order', async () => {
    const repository = await create();
    const abandon = (asked: Message, abandoning: (message: Message) => void) => {
      abandoning(asked);
      return asked;
    };
    const told = withdrawn(question('coordinator', 'builder-1', 'told'));
    told.tellAbandonmentTo(builder, new Date('2026-12-11T09:32:00.000Z'));
    const messages = [
      withdrawn(question('coordinator', 'builder-1', 'withdrawn from builder')),
      abandon(question('builder-1', 'coordinator', 'withdrawn by builder'), (asked) =>
        asked.withdrawBy(builder),
      ),
      abandon(question('builder-1', 'coordinator', 'coordinator removed'), (asked) =>
        asked.abandonOnRemovalOf(AgentName.create('coordinator')),
      ),
      abandon(question('coordinator', 'builder-1', 'builder removed'), (asked) =>
        asked.abandonOnRemovalOf(builder),
      ),
      told,
      question('coordinator', 'builder-1', 'pending'),
      withdrawn(question('coordinator', 'builder-2', 'not builder')),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const untold = await repository.findUntoldAbandonments(builder);

    expect(bodiesOf(untold)).toEqual(['withdrawn from builder', 'coordinator removed']);
  });

  it('keeps an abandonment told once it is saved again, and lists it untold no more', async () => {
    const repository = await create();
    const asked = withdrawn(question('coordinator', 'builder-1', 'withdrawn'));
    await repository.save(asked);
    asked.tellAbandonmentTo(builder, new Date('2026-12-11T09:32:00.000Z'));

    await repository.save(asked);

    const stored = (await repository.findById(asked.id)).getOrThrow();
    expect(stored.toPrimitives().abandonmentToldAt).toBe('2026-12-11T09:32:00.000Z');
    expect(await repository.findUntoldAbandonments(builder)).toEqual([]);
  });

  it("lists the agent's messages a search matches, newest first, leaving out other pairs'", async () => {
    const repository = await create();
    const messages = [
      noteTo('builder-1', 'Build the parser.'),
      noteTo('builder-2', 'Build the parser too.'),
      noteTo('builder-1', 'Build the lexer.'),
      question('builder-1', 'coordinator', 'Which parser?'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const found = await repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 50);

    expect(bodiesOf(found)).toEqual(['Which parser?', 'Build the parser.']);
  });

  it('lists at most the given number of matches, committed before a given message', async () => {
    const repository = await create();
    const messages = ['first', 'second', 'third', 'fourth'].map((place) =>
      noteTo('builder-1', `The ${place} parser note.`),
    );
    for (const message of messages) {
      await repository.save(message);
    }
    const before = Maybe.some(messages[2]?.id ?? MessageId.generate());

    const [firstPage, nextPage] = await Promise.all([
      repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 2),
      repository.findMatchingMessages(searchFor('parser'), before, 2),
    ]);

    expect(bodiesOf(firstPage)).toEqual(['The fourth parser note.', 'The third parser note.']);
    expect(bodiesOf(nextPage)).toEqual(['The second parser note.', 'The first parser note.']);
  });

  it('narrows a search by sender and kind, with every criterion together', async () => {
    const repository = await create();
    const messages = [
      question('coordinator', 'builder-1', 'Which parser?'),
      noteTo('builder-1', 'Build the parser.'),
      question('builder-1', 'coordinator', 'Which parser format?'),
      question('coordinator', 'builder-1', 'Which lexer?'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    const search = (text: string, sender: string, kind: string) =>
      MessageSearch.create({
        agent: builder,
        text: text === '' ? Maybe.none() : Maybe.some(SearchText.create(text)),
        sender: sender === '' ? Maybe.none() : Maybe.some(AgentName.create(sender)),
        kind: kind === '' ? Maybe.none() : Maybe.some(Kind.create(kind)),
      });

    const [bySender, byKind, together] = await Promise.all([
      repository.findMatchingMessages(search('', 'builder-1', ''), Maybe.none(), 50),
      repository.findMatchingMessages(search('', '', 'note'), Maybe.none(), 50),
      repository.findMatchingMessages(
        search('PARSER', 'coordinator', 'question'),
        Maybe.none(),
        50,
      ),
    ]);

    expect(bodiesOf(bySender)).toEqual(['Which parser format?']);
    expect(bodiesOf(byKind)).toEqual(['Build the parser.']);
    expect(bodiesOf(together)).toEqual(['Which parser?']);
  });

  it('matches search text across case beyond ASCII', async () => {
    const repository = await create();
    await repository.save(noteTo('builder-1', "LE PLAN DE L'ÉCOLE."));

    const found = await repository.findMatchingMessages(searchFor('école'), Maybe.none(), 50);

    expect(bodiesOf(found)).toEqual(["LE PLAN DE L'ÉCOLE."]);
  });

  it('counts only matches toward the limit, skipping newer messages that do not match', async () => {
    const repository = await create();
    const messages = [
      noteTo('builder-1', 'The parser, part A.'),
      noteTo('builder-1', 'The parser, part B.'),
      noteTo('builder-1', 'The lexer, part C.'),
      noteTo('builder-1', 'The lexer, part D.'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const found = await repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 2);

    expect(bodiesOf(found)).toEqual(['The parser, part B.', 'The parser, part A.']);
  });

  it('continues before a cursor with sender and kind, whether or not the cursor matches', async () => {
    const repository = await create();
    const messages = [
      question('coordinator', 'builder-1', 'Which parser first?'),
      question('builder-1', 'coordinator', 'Which parser format?'),
      noteTo('builder-1', 'Build the parser.'),
      question('coordinator', 'builder-1', 'Which parser last?'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }
    const search = MessageSearch.create({
      agent: builder,
      text: Maybe.some(SearchText.create('parser')),
      sender: Maybe.some(AgentName.create('coordinator')),
      kind: Maybe.some(Kind.create('question')),
    });
    const before = (index: number) => Maybe.some(messages[index]?.id ?? MessageId.generate());

    const [afterMatch, afterNonMatch] = await Promise.all([
      repository.findMatchingMessages(search, before(3), 50),
      repository.findMatchingMessages(search, before(2), 50),
    ]);

    expect(bodiesOf(afterMatch)).toEqual(['Which parser first?']);
    expect(bodiesOf(afterNonMatch)).toEqual(['Which parser first?']);
  });

  it('finds nothing before a cursor that no stored message has', async () => {
    const repository = await create();
    await repository.save(noteTo('builder-1', 'Build the parser.'));
    await repository.save(noteTo('builder-1', 'Test the parser.'));

    const found = await repository.findMatchingMessages(
      searchFor('parser'),
      Maybe.some(MessageId.generate()),
      50,
    );

    expect(found).toEqual([]);
  });

  it('orders sent and received matches together, newest first', async () => {
    const repository = await create();
    const messages = [
      noteTo('builder-1', 'Received parser A.'),
      question('builder-1', 'coordinator', 'Sent parser B?'),
      noteTo('builder-1', 'Received parser C.'),
    ];
    for (const message of messages) {
      await repository.save(message);
    }

    const [all, limited] = await Promise.all([
      repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 50),
      repository.findMatchingMessages(searchFor('parser'), Maybe.none(), 2),
    ]);

    expect(bodiesOf(all)).toEqual(['Received parser C.', 'Sent parser B?', 'Received parser A.']);
    expect(bodiesOf(limited)).toEqual(['Received parser C.', 'Sent parser B?']);
  });

  it('counts the messages between two agents, both ways and in any state, sent from a given time on', async () => {
    const repository = await create();
    const since = new Date('2026-12-11T09:30:12.345Z');
    const before = new Date(since.getTime() - 1);
    await repository.save(noteTo('builder-1'));
    await repository.save(acknowledged(question('builder-1', 'coordinator', 'Which parser?')));
    await repository.save(
      Message.fromPrimitives({
        ...noteTo('builder-1').toPrimitives(),
        sentAt: before.toISOString(),
      }),
    );
    await repository.save(noteTo('builder-1'));
    await repository.save(noteTo('builder-2'));
    await repository.save(question('builder-2', 'builder-1', 'Which file?'));
    await repository.save(question('builder-2', 'coordinator', 'Which branch?'));
    await repository.save(question('builder-1', 'builder-2', 'Which test?'));

    const count = await repository.countMessagesBetween(
      AgentName.create('coordinator'),
      builder,
      since,
    );

    expect(count).toBe(3);
  });

  it('counts held and rejected messages between two agents too', async () => {
    const repository = await create();
    const held = Message.fromPrimitives({
      ...noteTo('builder-1').toPrimitives(),
      hold: {
        state: 'rejected',
        hook: 'loop-guard',
        reason: 'Loop.',
        tellSender: true,
        hooksRun: [],
      },
    });
    await repository.save(held);

    const count = await repository.countMessagesBetween(
      builder,
      AgentName.create('coordinator'),
      new Date('2026-12-11T09:30:12.345Z'),
    );

    expect(count).toBe(1);
  });

  it('lists the abandonment of a question the operator rejected for its asker only', async () => {
    const repository = await create();
    const asked = Message.fromPrimitives({
      ...question('coordinator', 'builder-1', 'Which parser?').toPrimitives(),
      hold: { state: 'held', hook: 'loop-guard', reason: 'Loop.', tellSender: true, hooksRun: [] },
    });
    asked.reject([]);
    await repository.save(asked);

    const forAsker = await repository.findUntoldAbandonments(AgentName.create('coordinator'));
    const forAsked = await repository.findUntoldAbandonments(builder);

    expect(forAsker.map((message) => message.id.value)).toEqual([asked.id.value]);
    expect(forAsked).toEqual([]);
  });

  it('keeps a held or rejected message out of its recipient inbox and unread messages, and lets a released one in', async () => {
    const repository = await create();
    const held = heldTo('builder-1', 'held');
    const rejected = heldTo('builder-1', 'rejected');
    const released = heldTo('builder-1', 'released');
    for (const message of [held, rejected, released]) {
      await repository.save(message);
    }

    const open = await repository.findOpenMessages(builder, Maybe.none(), 10);
    const unread = await repository.findUnreadMessages(builder, 10);

    expect(open.map(({ id }) => id.value)).toEqual([released.id.value]);
    expect(unread.map(({ id }) => id.value)).toEqual([released.id.value]);
    expect(await repository.countOpenMessages(builder)).toBe(1);
    expect(await repository.countUnreadMessages(builder)).toBe(1);
  });

  it('lists no abandonment of a held question to its recipient', async () => {
    const repository = await create();
    const asked = Message.fromPrimitives({
      ...question('coordinator', 'builder-1', 'Which parser?').toPrimitives(),
      hold: { state: 'held', hook: 'loop-guard', reason: 'Loop.', tellSender: true, hooksRun: [] },
    });
    asked.withdrawBy(AgentName.create('coordinator'));
    await repository.save(asked);

    expect(await repository.findUntoldAbandonments(builder)).toEqual([]);
  });

  it('lists a conversation of a held message to its sender only, counting and ending with what each agent sees', async () => {
    const repository = await create();
    const alone = heldTo('builder-1', 'held');
    const visible = noteTo('builder-2', 'Visible.');
    await repository.save(alone);
    await repository.save(visible);
    const hidden = Message.fromPrimitives({
      ...replyFrom(visible, 'coordinator', 'Hidden.').toPrimitives(),
      hold: { state: 'held', hook: 'loop-guard', reason: 'Loop.', tellSender: true, hooksRun: [] },
    });
    await repository.save(hidden);

    const forRecipient = await repository.findConversations(builder, Maybe.none(), 10);
    const forOther = await repository.findConversations(
      AgentName.create('builder-2'),
      Maybe.none(),
      10,
    );
    const forSender = await repository.findConversations(
      AgentName.create('coordinator'),
      Maybe.none(),
      10,
    );

    expect(forRecipient).toEqual([]);
    expect(forOther.map(outlineOf)).toEqual([['Visible.', 'Visible.', 1]]);
    expect(forSender.map(outlineOf)).toEqual([
      ['Visible.', 'Hidden.', 2],
      ['Build the parser.', 'Build the parser.', 1],
    ]);
  });

  it('lists the messages of a conversation each agent sees, and every message for the operator', async () => {
    const repository = await create();
    const visible = noteTo('builder-1', 'Visible.');
    await repository.save(visible);
    const hidden = Message.fromPrimitives({
      ...replyFrom(visible, 'coordinator', 'Hidden.').toPrimitives(),
      hold: { state: 'held', hook: 'loop-guard', reason: 'Loop.', tellSender: true, hooksRun: [] },
    });
    await repository.save(hidden);

    const seen = async (viewer: Maybe<AgentName>) =>
      bodiesOf(await repository.findConversationMessages(visible.id, Maybe.none(), 10, viewer));

    expect(await seen(Maybe.some(builder))).toEqual(['Visible.']);
    expect(await seen(Maybe.some(AgentName.create('coordinator')))).toEqual([
      'Visible.',
      'Hidden.',
    ]);
    expect(await seen(Maybe.none())).toEqual(['Visible.', 'Hidden.']);
  });

  it('lists the holds and rejections a sender is still to be told, oldest first, and no rejected question', async () => {
    const repository = await create();
    const held = heldTo('builder-1', 'held');
    const told = heldTo('builder-1', 'held');
    told.tellHoldTo(AgentName.create('coordinator'), new Date('2026-12-11T09:31:00.000Z'));
    const rejected = heldTo('builder-2', 'rejected');
    const rejectedQuestion = Message.fromPrimitives({
      ...question('coordinator', 'builder-1', 'Which parser?').toPrimitives(),
      hold: { state: 'held', hook: 'loop-guard', reason: 'Loop.', tellSender: true, hooksRun: [] },
    });
    rejectedQuestion.reject([]);
    for (const message of [held, told, rejected, rejectedQuestion, noteTo('builder-1')]) {
      await repository.save(message);
    }

    const untold = await repository.findUntoldHolds(AgentName.create('coordinator'), 10);

    expect(untold.map(({ id }) => id.value)).toEqual([held.id.value, rejected.id.value]);
    expect(await repository.findUntoldHolds(builder, 10)).toEqual([]);
  });

  it('lists the held messages in commit order after a given message, at most the given number', async () => {
    const repository = await create();
    const [first, second, third] = ['builder-1', 'builder-2', 'builder-3'].map((to) =>
      heldTo(to, 'held'),
    );
    const released = heldTo('builder-1', 'released');
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('The test arranges three held messages.');
    }
    for (const message of [
      first,
      noteTo('builder-1'),
      second,
      released,
      heldTo('builder-2', 'rejected'),
      third,
    ]) {
      await repository.save(message);
    }

    const firstPage = await repository.findHeld(Maybe.none(), 2);
    const afterReleased = await repository.findHeld(Maybe.some(released.id), 10);

    expect(firstPage.map(({ id }) => id.value)).toEqual([first.id.value, second.id.value]);
    expect(afterReleased.map(({ id }) => id.value)).toEqual([third.id.value]);
  });

  it('counts the untold holds of a sender and lists at most the given number of them, oldest first', async () => {
    const repository = await create();
    const held = [
      heldTo('builder-1', 'held'),
      heldTo('builder-2', 'held'),
      heldTo('builder-3', 'held'),
    ];
    for (const message of held) {
      await repository.save(message);
    }

    const listed = await repository.findUntoldHolds(AgentName.create('coordinator'), 2);
    const count = await repository.countUntoldHolds(AgentName.create('coordinator'));

    expect(listed.map(({ id }) => id.value)).toEqual(held.slice(0, 2).map(({ id }) => id.value));
    expect(count).toBe(3);
  });

  it('lists the untold hold of a question whose abandonment is news for its sender too, beside that abandonment', async () => {
    const repository = await create();
    const asked = Message.fromPrimitives({
      ...question('coordinator', 'builder-1', 'Which parser?').toPrimitives(),
      hold: {
        state: 'released',
        hook: 'loop-guard',
        reason: 'Loop.',
        tellSender: true,
        hooksRun: [],
      },
    });
    asked.abandonOnRemovalOf(builder);
    await repository.save(asked);

    const coordinator = AgentName.create('coordinator');

    expect((await repository.findUntoldHolds(coordinator, 10)).map(({ id }) => id.value)).toEqual([
      asked.id.value,
    ]);
    expect(await repository.countUntoldHolds(coordinator)).toBe(1);
    expect(
      (await repository.findUntoldAbandonments(coordinator)).map(({ id }) => id.value),
    ).toEqual([asked.id.value]);
  });

  it('lists the untold hold of a question its own sender was removed from, and of a released note and a rejected note', async () => {
    const repository = await create();
    const coordinator = AgentName.create('coordinator');
    const asked = Message.fromPrimitives({
      ...question('coordinator', 'builder-1', 'Which parser?').toPrimitives(),
      hold: { state: 'held', hook: 'loop-guard', reason: 'Loop.', tellSender: true, hooksRun: [] },
    });
    asked.abandonOnRemovalOf(coordinator);
    const released = heldTo('builder-2', 'released');
    const rejected = heldTo('builder-3', 'rejected');
    for (const message of [asked, released, rejected]) {
      await repository.save(message);
    }

    const untold = await repository.findUntoldHolds(coordinator, 10);

    expect(untold.map(({ id }) => id.value)).toEqual([
      asked.id.value,
      released.id.value,
      rejected.id.value,
    ]);
    expect(await repository.countUntoldHolds(coordinator)).toBe(3);
  });

  it("leaves out of an agent's conversations one whose first message it cannot see", async () => {
    const repository = await create();
    const first = heldTo('builder-1', 'held');
    await repository.save(first);
    const later = Message.fromPrimitives({
      ...noteTo('builder-1', 'Visible later.').toPrimitives(),
      conversation: first.id.value,
      replyTo: first.id.value,
    });
    await repository.save(later);

    const forRecipient = await repository.findConversations(builder, Maybe.none(), 10);
    const forSender = await repository.findConversations(
      AgentName.create('coordinator'),
      Maybe.none(),
      10,
    );

    expect(forRecipient).toEqual([]);
    expect(forSender.map(outlineOf)).toEqual([['Build the parser.', 'Visible later.', 2]]);
  });

  it('lists the messages still held for a recipient, oldest first, and none decided or for others', async () => {
    const repository = await create();
    const first = heldTo('builder-1', 'held');
    const second = heldTo('builder-1', 'held');
    for (const message of [
      first,
      heldTo('builder-1', 'released'),
      heldTo('builder-1', 'rejected'),
      heldTo('builder-2', 'held'),
      noteTo('builder-1'),
      second,
    ]) {
      await repository.save(message);
    }

    const held = await repository.findHeldFor(builder);

    expect(held.map(({ id }) => id.value)).toEqual([first.id.value, second.id.value]);
  });

  it('lists the held messages and pending questions in commit order after a given message, at most the given number', async () => {
    const repository = await create();
    const held = heldTo('builder-1', 'held');
    const asked = question('coordinator', 'builder-1', 'Which parser?');
    const answered = question('coordinator', 'builder-1', 'Which lexer?');
    const later = question('builder-2', 'coordinator', 'Which tests?');
    for (const message of [
      held,
      noteTo('builder-1'),
      heldTo('builder-1', 'released'),
      asked,
      heldTo('builder-2', 'rejected'),
      later,
    ]) {
      await repository.save(message);
    }
    await repository.save(answered);
    await answerAndSave(repository, answered);

    const firstPage = await repository.findWaiting(Maybe.none(), 2);
    const afterAsked = await repository.findWaiting(Maybe.some(asked.id), 10);

    expect(firstPage.map(({ id }) => id.value)).toEqual([held.id.value, asked.id.value]);
    expect(afterAsked.map(({ id }) => id.value)).toEqual([later.id.value]);
  });
};
