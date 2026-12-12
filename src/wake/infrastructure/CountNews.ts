import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { NewsCount } from '@/wake/infrastructure/NewsCount';

// Counts an agent's news when a notifier delivers; the composition root passes messaging's count.
export type CountNews = (agent: AgentName) => Promise<NewsCount>;
