import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { NewsPointer } from '@/messaging/infrastructure/adapters/NewsPointer';

describe('The news pointer', () => {
  it('counts the news for the agent and names the wait tool', () => {
    const text = NewsPointer.textFor(AgentName.create('builder'), 2);

    expect(text).toBe('<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>');
  });
  it('says message in the singular for one', () => {
    const text = NewsPointer.textFor(AgentName.create('builder'), 1);

    expect(text).toBe('<ripple>1 new message for builder. Call the ripple wait tool.</ripple>');
  });
});
