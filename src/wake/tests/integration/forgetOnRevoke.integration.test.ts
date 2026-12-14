import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FakeInterleavedTransaction } from '@/messaging/tests/fakes/FakeInterleavedTransaction';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import type { HerdrClient } from '@/wake/infrastructure/adapters/herdr/HerdrClient';
import { HerdrHints } from '@/wake/infrastructure/adapters/herdr/HerdrHints';
import { HerdrNotifier } from '@/wake/infrastructure/adapters/herdr/HerdrNotifier';
import { WakeRoutes } from '@/wake/infrastructure/WakeRoutes';

type UseCases = ReturnType<typeof inMemoryUseCases>;

// The Herdr route over the real messaging use cases: the lead sends the builder a note, and the
// route, which holds the builder's pane, reads its counts and types. A rotation or a removal of the
// builder commits just before the k-th transaction the send and its delivery open, k = 1 to N, N
// counted on a dry run: after it, nothing is typed into the builder's pane. Every delivery the
// route starts is kept, so the test reads what was typed once all of them have ended.
const world = () => {
  const agentRepository = new InMemoryAgentRepository(
    ['lead', 'builder'].map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
  );
  const transaction = new FakeInterleavedTransaction(new ImmediateTransaction());
  const prompts: string[] = [];
  const deliveries: Promise<void>[] = [];
  const client: HerdrClient = {
    status: async () => 'idle',
    prompt: async (_hint, text) => {
      prompts.push(text);
    },
    watch: () => () => undefined,
    close: () => undefined,
  };
  const hints = new HerdrHints();
  hints.record('builder', new Headers({ 'Ripple-Herdr-Pane': 'w1:p2' }));
  let useCases: UseCases | undefined;
  const herdr = new HerdrNotifier(
    hints,
    client,
    (agent) => (useCases as UseCases).countNews.execute(agent.toPrimitives()),
    () => undefined,
  );
  const route = new WakeRoutes([
    {
      reaches: (agent) => herdr.reaches(agent),
      notify: (agent) => {
        deliveries.push(herdr.deliver(agent));
      },
      recordHint: (agentName, headers) => herdr.recordHint(agentName, headers),
      recordToolCall: (agentName, meta) => herdr.recordToolCall(agentName, meta),
      forget: (agent) => herdr.forget(agent),
      close: () => herdr.close(),
    },
  ]);
  useCases = inMemoryUseCases({
    agentRepository,
    messageRepository: new InMemoryMessageRepository(),
    transaction,
    notifier: route,
  });
  const sendAndDeliver = async () => {
    await (useCases as UseCases).sendMessage
      .execute({
        sender: 'lead',
        token: tokenOf('lead'),
        to: ['builder'],
        kind: 'note',
        body: 'Ready.',
      })
      .catch(() => undefined);
    await Promise.all(deliveries);
  };
  return { useCases, transaction, prompts, deliveries, sendAndDeliver, herdr };
};

describe('A wake route meeting a rotation or a removal of its agent', () => {
  it.each([
    ['rotation', (useCases: UseCases) => useCases.rotateAgentToken.execute('builder')],
    ['removal', (useCases: UseCases) => useCases.removeAgent.execute('builder')],
  ])(
    'types nothing once a %s has committed, whichever transaction it precedes',
    async (_change, revoke) => {
      const dryRun = world();
      await dryRun.sendAndDeliver();
      const transactions = Array.from(
        { length: dryRun.transaction.opened },
        (_, index) => index + 1,
      );

      const typed = [];
      for (const before of transactions) {
        const run = world();
        run.transaction.interleave(before, async () => {
          await revoke(run.useCases as UseCases);
        });
        await run.sendAndDeliver();
        typed.push(run.prompts.length);
      }

      expect([dryRun.prompts.length, dryRun.deliveries.length]).toEqual([1, 1]);
      expect(transactions.length).toBeGreaterThan(1);
      expect(typed).toEqual(transactions.map(() => 0));
    },
  );

  // A request of the old session, authenticated before the rotation, records its pane just before
  // the rotation's transaction: the forget comes after the commit, so it still drops that pane.
  it('forgets a pane an old-token request recorded just before the rotation committed', async () => {
    const run = world();
    run.transaction.interleave(1, async () => {
      run.herdr.recordHint('builder', new Headers({ 'Ripple-Herdr-Pane': 'w1:p2' }));
    });
    await (run.useCases as UseCases).rotateAgentToken.execute('builder');

    await run.sendAndDeliver();

    expect(run.prompts).toEqual([]);
  });
});
