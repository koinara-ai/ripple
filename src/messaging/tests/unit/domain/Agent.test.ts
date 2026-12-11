import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';

describe('Agent', () => {
  it('counts its last seen time as outdated until it is first seen', () => {
    const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');

    const isOutdated = agent.isLastSeenOutdatedAt(new Date('2026-12-11T09:30:12.345Z'));

    expect(isOutdated).toBe(true);
  });

  it('counts its last seen time as outdated a minute later, not within the minute', () => {
    const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');
    agent.markSeenAt(new Date('2026-12-11T09:30:00.000Z'));

    const outdated = ['09:30:00.000', '09:30:59.999', '09:31:00.000'].map((time) =>
      agent.isLastSeenOutdatedAt(new Date(`2026-12-11T${time}Z`)),
    );

    expect(outdated).toEqual([false, false, true]);
  });

  it('counts a last seen time ahead of the clock as outdated, so a clock set back frees it', () => {
    const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');
    agent.markSeenAt(new Date('2026-12-11T10:30:00.000Z'));

    const outdated = ['09:30:00.000', '10:29:59.999'].map((time) =>
      agent.isLastSeenOutdatedAt(new Date(`2026-12-11T${time}Z`)),
    );

    expect(outdated).toEqual([true, true]);
  });

  it('keeps the time it was last seen', () => {
    const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');

    agent.markSeenAt(new Date('2026-12-11T09:30:12.345Z'));

    expect(agent.toPrimitives()).toEqual({
      name: 'builder-1',
      tokenHash: 'hash-1',
      status: 'active',
      lastSeenAt: '2026-12-11T09:30:12.345Z',
    });
  });

  it('is rebuilt from its primitives with the time it was last seen', () => {
    const primitives = {
      tokenHash: 'hash-1',
      status: 'active' as const,
      lastSeenAt: '2026-12-11T09:30:12.345Z',
    };

    const agent = Agent.fromPrimitives(AgentName.create('builder-1'), primitives);

    expect(agent.toPrimitives()).toEqual({ name: 'builder-1', ...primitives });
  });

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

    expect(rotate).toThrow(
      expect.objectContaining({
        code: 'agent_removed',
        message:
          'builder-1 was removed, so it cannot get a new token. Register a new name with ripple agent add.',
      }),
    );
    expect(agent.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
  });

  it('is removed with its token hash cleared', () => {
    const agent = Agent.register(AgentName.create('builder-1'), 'hash-1');

    agent.remove();

    expect(agent.isActive()).toBe(false);
    expect(agent.toPrimitives()).toEqual({ name: 'builder-1', status: 'removed' });
  });

  it('keeps the time it was last seen through a rotation and a removal', () => {
    const rotated = Agent.register(AgentName.create('builder-1'), 'old-hash');
    const removed = Agent.register(AgentName.create('builder-2'), 'hash-2');
    for (const agent of [rotated, removed]) {
      agent.markSeenAt(new Date('2026-12-11T09:30:12.345Z'));
    }

    rotated.rotateToken('new-hash');
    removed.remove();

    expect([rotated, removed].map((agent) => agent.toPrimitives().lastSeenAt)).toEqual([
      '2026-12-11T09:30:12.345Z',
      '2026-12-11T09:30:12.345Z',
    ]);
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
