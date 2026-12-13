import { describe } from 'bun:test';
import { InMemoryRefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import { refusalRepositoryContract } from '@/messaging/tests/contracts/refusalRepositoryContract';

describe('The in-memory refusal repository', () => {
  refusalRepositoryContract(async () => new InMemoryRefusalRepository());
});
