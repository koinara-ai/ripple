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

  it.todo('is removed with its token hash cleared');
});
