import { describe, expect, it } from 'bun:test';
import { Message } from '@/messaging/domain/entities/Message';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageSearch } from '@/messaging/domain/value-objects/MessageSearch';
import { SearchText } from '@/messaging/domain/value-objects/SearchText';
import { delivered } from '@/messaging/tests/unit/domain/delivered';
import { Maybe } from '@/shared/domain/Maybe';
import { refusalOf } from './refusalOf';

const message = (sender: string, recipient: string, kind: string, body: string) =>
  Message.send({
    sender: AgentName.create(sender),
    recipient: AgentName.create(recipient),
    kind: Kind.createForFirstMessage(kind),
    ...delivered(Body.create(body)),
    sentAt: new Date('2026-12-11T09:30:12.345Z'),
    idempotencyKey: Maybe.none(),
  });

describe('MessageSearch', () => {
  it('refuses a search with no criterion, naming text', () => {
    const criteria = {
      agent: AgentName.create('builder-1'),
      text: Maybe.none<SearchText>(),
      sender: Maybe.none<AgentName>(),
      kind: Maybe.none<Kind>(),
    };

    const refusal = refusalOf(() => MessageSearch.create(criteria));

    expect(refusal).toEqual({
      refusal: 'invalid_argument',
      argument: 'text',
      message: 'Give text, from or kind: search needs at least one.',
    });
  });

  it("matches the agent's message whose body holds the text, never another pair's", () => {
    const search = MessageSearch.create({
      agent: AgentName.create('builder-1'),
      text: Maybe.some(SearchText.create('parser')),
      sender: Maybe.none(),
      kind: Maybe.none(),
    });

    const matched = [
      message('coordinator', 'builder-1', 'note', 'Build the parser.'),
      message('builder-1', 'coordinator', 'result', 'The parser is done.'),
      message('coordinator', 'builder-1', 'note', 'Build the lexer.'),
      message('coordinator', 'builder-2', 'note', 'Build the parser.'),
    ].map((candidate) => search.matches(candidate));

    expect(matched).toEqual([true, true, false, false]);
  });

  it('matches only the given sender and kind, with every criterion together', () => {
    const search = MessageSearch.create({
      agent: AgentName.create('builder-1'),
      text: Maybe.some(SearchText.create('parser')),
      sender: Maybe.some(AgentName.create('coordinator')),
      kind: Maybe.some(Kind.create('question')),
    });

    const matched = [
      message('coordinator', 'builder-1', 'question', 'Which parser?'),
      message('coordinator', 'builder-1', 'note', 'Build the parser.'),
      message('builder-1', 'coordinator', 'question', 'Which parser?'),
      message('coordinator', 'builder-1', 'question', 'Which lexer?'),
    ].map((candidate) => search.matches(candidate));

    expect(matched).toEqual([true, false, false, false]);
  });

  it("matches the body only, never the sender's name or the kind", () => {
    const search = (text: string) =>
      MessageSearch.create({
        agent: AgentName.create('builder-1'),
        text: Maybe.some(SearchText.create(text)),
        sender: Maybe.none(),
        kind: Maybe.none(),
      });
    const note = message('coordinator', 'builder-1', 'note', 'Build the parser.');

    const matches = [search('coordinator').matches(note), search('note').matches(note)];

    expect(matches).toEqual([false, false]);
  });
});
