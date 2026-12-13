import { describe } from 'bun:test';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { contactRepositoryContract } from '@/messaging/tests/contracts/contactRepositoryContract';

describe('The in-memory contact repository', () => {
  contactRepositoryContract(async () => ({
    contacts: new InMemoryContactRepository(),
    agents: new InMemoryAgentRepository(),
  }));
});
