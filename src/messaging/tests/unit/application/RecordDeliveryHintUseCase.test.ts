import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FakeInterleavedTransaction } from '@/messaging/tests/fakes/FakeInterleavedTransaction';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf, tokenRefusal } from '@/messaging/tests/unit/testTokens';

type UseCases = ReturnType<typeof inMemoryUseCases>;

const world = () => {
  const agentRepository = new InMemoryAgentRepository([
    Agent.register(AgentName.create('builder'), tokenHashOf('builder')),
  ]);
  const transaction = new FakeInterleavedTransaction(new ImmediateTransaction());
  return { transaction, ...inMemoryUseCases({ agentRepository, transaction }) };
};

describe('Recording a delivery hint', () => {
  it("records it while the token is its agent's", async () => {
    const useCases = world();
    const recorded: string[] = [];

    await useCases.recordDeliveryHint.execute('builder', tokenOf('builder'), () =>
      recorded.push('hint'),
    );

    expect(recorded).toEqual(['hint']);
  });

  // A rotation or a removal committed just before the k-th transaction the record opens, k = 1 to
  // N, N counted on a dry run: the token is refused and nothing is recorded.
  it.each([
    ['rotation', (useCases: UseCases) => useCases.rotateAgentToken.execute('builder')],
    ['removal', (useCases: UseCases) => useCases.removeAgent.execute('builder')],
  ])('records nothing once a %s has committed, refusing the token', async (_change, revoke) => {
    const dryRun = world();
    await dryRun.recordDeliveryHint.execute('builder', tokenOf('builder'), () => {});
    const transactions = Array.from({ length: dryRun.transaction.opened }, (_, index) => index + 1);

    const outcomes = [];
    for (const before of transactions) {
      const useCases = world();
      useCases.transaction.interleave(before, async () => {
        await revoke(useCases);
      });
      const recorded: string[] = [];
      const refusal = await useCases.recordDeliveryHint
        .execute('builder', tokenOf('builder'), () => recorded.push('hint'))
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      outcomes.push({ refusal, recorded });
    }

    expect(transactions).toEqual([1]);
    expect(outcomes).toEqual([{ refusal: expect.objectContaining(tokenRefusal), recorded: [] }]);
  });
});
