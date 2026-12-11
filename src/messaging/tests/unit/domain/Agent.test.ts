import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';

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

  it('holds only its current token, refusing a rotated one and any once removed', () => {
    const rotated = Agent.register(AgentName.create('builder-1'), 'old-hash');
    rotated.rotateToken('new-hash');
    const removed = Agent.register(AgentName.create('builder-2'), 'hash-2');
    removed.remove();

    const checks = [
      () => rotated.checkToken('new-hash'),
      () => rotated.checkToken('old-hash'),
      () => removed.checkToken('hash-2'),
    ];

    const refusal = expect.objectContaining({
      code: 'token_invalid',
      message:
        'Ripple refused this agent token: it was rotated or revoked, or belongs to another daemon.',
    });
    expect(checks[0]).not.toThrow();
    expect(checks[1]).toThrow(refusal);
    expect(checks[2]).toThrow(refusal);
  });
});
