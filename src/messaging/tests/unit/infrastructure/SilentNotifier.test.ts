import { describe, expect, it } from 'bun:test';
import { AgentName } from '../../../domain/value-objects/AgentName';
import { SilentNotifier } from '../../../infrastructure/adapters/SilentNotifier';

describe('The silent notifier', () => {
  it('wakes no one and returns at once, as this version builds no wake path', () => {
    const notifier = new SilentNotifier();

    const notified = notifier.notify(AgentName.create('builder-1'));

    expect(notified).toBeUndefined();
  });
});
