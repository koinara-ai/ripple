import { describe, expect, it } from 'bun:test';
import { Agent } from '../../../domain/entities/Agent';
import { AgentName } from '../../../domain/value-objects/AgentName';

describe('Agent', () => {
  it('takes a new token hash when its token is rotated, staying active', () => {
    const agent = Agent.register(AgentName.create('builder-1'), 'old-hash');

    agent.rotateToken('new-hash');

    expect(agent.toPrimitives()).toEqual({
      name: 'builder-1',
      tokenHash: 'new-hash',
      status: 'active',
    });
  });

  it('refuses to rotate the token of a removed agent, keeping it removed', () => {
    const agent = Agent.fromPrimitives(AgentName.create('builder-1'), { status: 'removed' });

    const rotate = () => agent.rotateToken('new-hash');

    expect(rotate).toThrow(expect.objectContaining({ code: 'agent_removed' }));
    expect(agent.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
  });

  it('is removed with its token hash cleared', () => {
    const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');

    agent.remove();

    expect(agent.isActive()).toBe(false);
    expect(agent.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
  });

  it('receives messages while active, and refuses them once removed', () => {
    const active = Agent.register(AgentName.create('builder-1'), 'hash-1');
    const removed = Agent.register(AgentName.create('builder-2'), 'hash-2');
    removed.remove();

    const [receiveActive, receiveRemoved] = [
      () => active.checkReceivesMessages(),
      () => removed.checkReceivesMessages(),
    ];

    expect(receiveActive).not.toThrow();
    expect(receiveRemoved).toThrow(
      expect.objectContaining({
        code: 'recipient_removed',
        message: 'builder-2 was removed and will never read a message.',
      }),
    );
  });
});
