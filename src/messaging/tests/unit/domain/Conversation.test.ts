import { describe, expect, it } from 'bun:test';
import { Conversation } from '@/messaging/domain/entities/Conversation';
import { Message } from '@/messaging/domain/entities/Message';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';

const at = new Date('2026-12-11T09:30:12.345Z');
const coordinator = AgentName.create('coordinator');
const builder = AgentName.create('builder-1');

const handover = () =>
  Message.send({
    sender: coordinator,
    recipient: builder,
    kind: Kind.createForFirstMessage('note'),
    ...delivered(Body.create('Build the parser.')),
    sentAt: at,
    idempotencyKey: Maybe.none(),
  });

const replyTo = (message: Message, replier: AgentName, kind: string) =>
  message.reply({
    replier,
    kind: Kind.create(kind),
    ...delivered(Body.create('A reply.')),
    sentAt: at,
    idempotencyKey: Maybe.none(),
  });

describe('A conversation', () => {
  it('is named after its first message, and knows its latest message and how many it holds', () => {
    const first = handover();
    const question = replyTo(first, builder, 'question');
    const answer = replyTo(question, coordinator, 'answer');

    const conversation = Conversation.create([first, question, answer]);

    expect([
      conversation.id().toPrimitives(),
      conversation.first().id.toPrimitives(),
      conversation.latest().id.toPrimitives(),
      conversation.count(),
    ]).toEqual([first.id.toPrimitives(), first.id.toPrimitives(), answer.id.toPrimitives(), 3]);
  });

  it('names the other agent, seen from either of its two', () => {
    const first = handover();
    const conversation = Conversation.create([first, replyTo(first, builder, 'note')]);

    const others = [conversation.otherAgentThan(coordinator), conversation.otherAgentThan(builder)];

    expect(others.map((agent) => agent.toPrimitives())).toEqual(['builder-1', 'coordinator']);
  });

  it('counts the messages open for an agent: addressed to it and not acknowledged', () => {
    const first = handover();
    const question = replyTo(first, builder, 'question');
    const handled = replyTo(question, coordinator, 'note');
    const open = replyTo(question, coordinator, 'note');
    first.acknowledgeBy(builder, at);
    handled.acknowledgeBy(builder, at);
    const conversation = Conversation.create([first, question, handled, open]);

    const counts = [conversation.countOpenFor(builder), conversation.countOpenFor(coordinator)];

    expect(counts).toEqual([1, 1]);
  });

  it('tells whether one of its messages is a result', () => {
    const first = handover();
    const question = replyTo(first, builder, 'question');
    const result = replyTo(first, builder, 'result');

    const hasResult = [
      Conversation.create([first, question]).hasResult(),
      Conversation.create([first, question, result]).hasResult(),
    ];

    expect(hasResult).toEqual([false, true]);
  });

  it('answers from a summary of its messages as from the messages themselves', () => {
    const first = handover();
    const result = replyTo(first, builder, 'result');

    const conversation = Conversation.summarize({
      first,
      latest: result,
      count: 3,
      openForFirstRecipient: 1,
      openForFirstSender: 2,
      hasResult: true,
    });

    expect([
      conversation.latest().id.toPrimitives(),
      conversation.count(),
      conversation.countOpenFor(builder),
      conversation.countOpenFor(coordinator),
      conversation.hasResult(),
    ]).toEqual([result.id.toPrimitives(), 3, 1, 2, true]);
  });

  it('cannot exist without its first message', () => {
    const create = () => Conversation.create([]);

    expect(create).toThrow('A conversation holds at least its first message');
  });
});
