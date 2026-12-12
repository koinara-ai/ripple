import { describe } from 'bun:test';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { messageRepositoryContract } from '@/messaging/tests/contracts/messageRepositoryContract';

describe('The in-memory message repository', () => {
  messageRepositoryContract(async () => new InMemoryMessageRepository());
});
