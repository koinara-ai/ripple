import { mock } from 'bun:test';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { MessagingFactory, type MessagingPorts } from '@/messaging/infrastructure/MessagingFactory';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { UnservedNewsRequests } from '@/messaging/tests/fakes/UnservedNewsRequests';

const defaultPorts = () => ({
  agentRepository: new InMemoryAgentRepository(),
  contactRepository: new InMemoryContactRepository(),
  messageRepository: new InMemoryMessageRepository(),
  transaction: new ImmediateTransaction(),
  clock: new FixedClock(new Date('2026-12-11T09:30:12.345Z')),
  newsSignal: new QuietNewsSignal(),
  notifier: { notify: mock() },
  newsRequests: new UnservedNewsRequests(),
});

// The messaging use cases on in-memory adapters, built where the daemon builds its own. A test
// passes only the ports it observes or arranges, and keeps its own reference to each. To act at
// another instant, it builds again with the same repositories and another clock.
export const inMemoryUseCases = (given: Partial<MessagingPorts> = {}) =>
  MessagingFactory.createUseCases({ ...defaultPorts(), ...given });
