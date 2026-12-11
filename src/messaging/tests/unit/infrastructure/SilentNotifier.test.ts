import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { SilentNotifier } from '@/messaging/infrastructure/adapters/SilentNotifier';

describe('The silent notifier', () => {
  it('returns at once without failing, as this version builds no wake path', () => {
    const notifier = new SilentNotifier();

    const notified = notifier.notify(AgentName.create('builder-1'));

    expect(notified).toBeUndefined();
  });
});
