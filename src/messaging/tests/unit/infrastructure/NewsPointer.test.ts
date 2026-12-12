import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { NewsPointer } from '@/messaging/infrastructure/adapters/NewsPointer';

const builder = AgentName.create('builder');

describe('The news pointer', () => {
  it('counts the unread messages for the agent and names the wait tool', () => {
    const text = NewsPointer.textFor(builder, { unread: 2, other: 0 });

    expect(text.getOrThrow()).toBe(
      '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>',
    );
  });
  it('says message in the singular for one', () => {
    const text = NewsPointer.textFor(builder, { unread: 1, other: 0 });

    expect(text.getOrThrow()).toBe(
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    );
  });
  it('says news for the agent when nothing is unread but other news waits', () => {
    const text = NewsPointer.textFor(builder, { unread: 0, other: 1 });

    expect(text.getOrThrow()).toBe('<ripple>news for builder. Call the ripple wait tool.</ripple>');
  });
  it('counts the unread messages when other news waits too', () => {
    const text = NewsPointer.textFor(builder, { unread: 2, other: 1 });

    expect(text.getOrThrow()).toBe(
      '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>',
    );
  });
  it('announces nothing when there is no news', () => {
    const text = NewsPointer.textFor(builder, { unread: 0, other: 0 });

    expect(text.isNone()).toBe(true);
  });
});
