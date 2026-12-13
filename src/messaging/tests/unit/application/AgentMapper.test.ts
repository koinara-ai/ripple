import { describe, expect, it } from 'bun:test';
import { AgentMapper } from '@/messaging/application/AgentMapper';
import { Agent } from '@/messaging/domain/entities/Agent';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';

describe('The agent mapper', () => {
  it('leaves last_seen_at out for an agent never seen, rather than giving it no value', () => {
    const neverSeen = Agent.register(AgentName.create('builder-1'), 'hash-b');

    const dto = AgentMapper.toDto(neverSeen, false);

    expect(Object.keys(dto)).toEqual(['name', 'status', 'waiting']);
  });

  it('gives a seen agent when it was last seen, with whether it is waiting', () => {
    const seen = Agent.register(AgentName.create('builder-1'), 'hash-b');
    seen.markSeenAt(new Date('2026-12-11T09:30:12.345Z'));

    const dto = AgentMapper.toDto(seen, true);

    expect(dto).toEqual({
      name: 'builder-1',
      status: 'active',
      last_seen_at: '2026-12-11T09:30:12.345Z',
      waiting: true,
    });
  });
});
