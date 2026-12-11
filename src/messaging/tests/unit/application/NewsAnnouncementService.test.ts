import { describe, expect, it, mock, spyOn } from 'bun:test';
import { NewsAnnouncementService } from '@/messaging/application/NewsAnnouncementService';
import type { Notifier } from '@/messaging/application/ports/Notifier';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';

const [builder, coordinator] = [AgentName.create('builder-1'), AgentName.create('coordinator')];

describe('Announcing news', () => {
  it('raises the signal for every agent that got news', () => {
    const newsSignal = new QuietNewsSignal();
    const raise = spyOn(newsSignal, 'raise');
    const announcement = new NewsAnnouncementService(newsSignal, { notify: mock() });

    announcement.announce([builder, coordinator]);

    expect(raise).toHaveBeenCalledWith([builder, coordinator]);
  });

  it('notifies each agent that had no live wait, once, and never one that waited, though the raise ends its wait', () => {
    const notifier: Notifier = { notify: mock() };
    const announcement = new NewsAnnouncementService(new QuietNewsSignal(['builder-1']), notifier);

    announcement.announce([builder, coordinator, coordinator]);

    expect(notifier.notify).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledWith(coordinator);
  });

  it('lets a failed notification change nothing, and notifies the next agent', () => {
    const notifier: Notifier = {
      notify: mock((agent: AgentName) => {
        if (agent.equals(coordinator)) {
          throw new Error('The wake path is down');
        }
      }),
    };
    const announcement = new NewsAnnouncementService(new QuietNewsSignal(), notifier);

    const announce = () => announcement.announce([coordinator, builder]);

    expect(announce).not.toThrow();
    expect(notifier.notify).toHaveBeenLastCalledWith(builder);
  });
});
