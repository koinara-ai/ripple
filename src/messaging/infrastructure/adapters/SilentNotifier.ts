import type { Notifier } from '@/messaging/application/ports/Notifier';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';

// The notifier of this version: no wake path is common to every harness, so it does nothing, and
// an agent learns of its news by waiting (ADRs 0008 and 0009).
export class SilentNotifier implements Notifier {
  notify(_agent: AgentName): void {}
}
