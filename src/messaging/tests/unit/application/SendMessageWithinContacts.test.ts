import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { FakeInterleavedTransaction } from '@/messaging/tests/fakes/FakeInterleavedTransaction';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';

const name = (text: string) => AgentName.create(text);

const removedAgents = ['retired', 'gone'];
const everyAgent = ['coordinator', 'lead-7', 'impl-7', 'lead-8', 'free-1', 'free-2'];

// lead-7 is scoped with the coordinator, impl-7 and the removed retired; free-1 and free-2 are not
// scoped, nor is the removed gone. The contacts are arranged through the operator's use case.
const createUseCases = async () => {
  const agentRepository = new InMemoryAgentRepository([
    ...everyAgent.map((agent) => Agent.register(name(agent), tokenHashOf(agent))),
    ...removedAgents.map((agent) => {
      const removed = Agent.register(name(agent), tokenHashOf(agent));
      removed.remove();
      return removed;
    }),
  ]);
  const contactRepository = new InMemoryContactRepository();
  const messageRepository = new InMemoryMessageRepository();
  const transaction = new FakeInterleavedTransaction(new ImmediateTransaction());
  const useCases = inMemoryUseCases({
    agentRepository,
    contactRepository,
    messageRepository,
    transaction,
  });
  await useCases.setContacts.execute('lead-7', ['coordinator', 'impl-7', 'retired']);
  transaction.opened = 0;
  return { contactRepository, messageRepository, transaction, ...useCases };
};

type UseCases = Awaited<ReturnType<typeof createUseCases>>;

const sendFrom = (sender: string, to: string[], idempotencyKey?: string) => ({
  sender,
  token: tokenOf(sender),
  to,
  kind: 'note',
  body: 'Build it.',
  ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
});

const storedCount = async (messageRepository: InMemoryMessageRepository) => {
  const counts = await Promise.all(
    [...everyAgent, ...removedAgents].map((agent) =>
      messageRepository.countOpenMessages(name(agent)),
    ),
  );
  return counts.reduce((total, count) => total + count, 0);
};

// What a send did: its refusal's code and message, or `stored`, and how many messages it stored.
const outcomeOf = async (
  { sendMessage, messageRepository }: UseCases,
  send: ReturnType<typeof sendFrom>,
) => {
  const refusal = await sendMessage.execute(send).then(
    () => 'stored',
    (error) => ({ code: error.code, message: error.message }),
  );
  return { refusal, stored: await storedCount(messageRepository) };
};

const refused = (code: string, message: string) => ({ refusal: { code, message }, stored: 0 });

const outsideContacts = (to: string) =>
  refused(
    'recipient_not_contact',
    `You can send only to your contacts (coordinator, impl-7, retired): "${to}" is not one of them.`,
  );

const unknown = (to: string) =>
  refused(
    'recipient_unknown',
    `No agent is named "${to}". Call agents for the names you can send to.`,
  );

describe('Sending within reach', () => {
  it('stores a message from a scoped agent to one of its contacts', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('lead-7', ['impl-7']));

    expect(outcome).toEqual({ refusal: 'stored', stored: 1 });
  });

  it('refuses a scoped agent a recipient outside its contacts, storing nothing', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('lead-7', ['free-1']));

    expect(outcome).toEqual(outsideContacts('free-1'));
  });

  it('refuses a scoped agent a name no agent has as outside its contacts, not as unknown', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('lead-7', ['nobody']));

    expect(outcome).toEqual(outsideContacts('nobody'));
  });

  it('refuses a scoped agent a send to itself as to itself, storing nothing', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('lead-7', ['lead-7']));

    expect(outcome).toEqual(
      refused('recipient_self', 'You are lead-7: you cannot send a message to yourself.'),
    );
  });

  it('refuses a removed contact as removed, storing nothing', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('lead-7', ['retired']));

    expect(outcome).toEqual(
      refused('recipient_removed', 'retired was removed and will never read a message.'),
    );
  });

  it('judges every address for @ before the contacts of a scoped agent', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('lead-7', ['free-1', 'impl-7@laptop']));

    expect(outcome).toMatchObject({ refusal: { code: 'address_unsupported' }, stored: 0 });
  });

  it('refuses a whole list from a scoped agent at its first recipient out of reach', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(
      useCases,
      sendFrom('lead-7', ['coordinator', 'free-1', 'nobody']),
    );

    expect(outcome).toEqual(outsideContacts('free-1'));
  });

  it('refuses a scoped agent whose last contact was dropped any other agent', async () => {
    const useCases = await createUseCases();
    await useCases.setContacts.execute('coordinator', ['lead-8', 'impl-7']);
    await useCases.setContacts.execute('coordinator', ['impl-7']);

    const outcome = await outcomeOf(useCases, sendFrom('lead-8', ['free-1']));

    expect(outcome).toEqual(
      refused(
        'recipient_not_contact',
        'You have no contacts, so you cannot send to "free-1" or any other agent.',
      ),
    );
  });

  it('refuses an agent that is not scoped a scoped agent as a name no agent has', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('free-1', ['impl-7']));

    expect(outcome).toEqual(unknown('impl-7'));
  });

  it('refuses an agent that is not scoped a removed scoped agent as a name no agent has', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('free-1', ['retired']));

    expect(outcome).toEqual(unknown('retired'));
  });

  it('refuses an agent that is not scoped a removed agent that is not scoped as removed', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('free-1', ['gone']));

    expect(outcome).toEqual(
      refused('recipient_removed', 'gone was removed and will never read a message.'),
    );
  });

  it('refuses an agent that is not scoped a name no agent has as unknown', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('free-1', ['nobody']));

    expect(outcome).toEqual(unknown('nobody'));
  });

  it('stores a message between two agents that are not scoped', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('free-1', ['free-2']));

    expect(outcome).toEqual({ refusal: 'stored', stored: 1 });
  });

  it('refuses a whole list from an agent that is not scoped at its first recipient out of reach', async () => {
    const useCases = await createUseCases();

    const outcome = await outcomeOf(useCases, sendFrom('free-1', ['free-2', 'lead-7', 'nobody']));

    expect(outcome).toEqual(unknown('lead-7'));
  });

  it('replays a send stored before its recipient went out of reach, storing nothing', async () => {
    const { setContacts, messageRepository, sendMessage } = await createUseCases();
    const [first] = await sendMessage.execute(sendFrom('free-1', ['free-2'], 'k-1'));
    await setContacts.execute('free-2', ['lead-8']);

    const [replayed] = await sendMessage.execute(sendFrom('free-1', ['free-2'], 'k-1'));

    expect(replayed).toEqual({ ...first, replay: true });
    expect(await storedCount(messageRepository)).toBe(1);
  });

  it('refuses a send when a contact change commits before any transaction it opens', async () => {
    const dryRun = await createUseCases();
    await dryRun.sendMessage.execute(sendFrom('lead-7', ['coordinator']));
    const transactions = Array.from({ length: dryRun.transaction.opened }, (_, index) => index + 1);

    const outcomes = await Promise.all(
      transactions.map(async (before) => {
        const useCases = await createUseCases();
        useCases.transaction.interleave(before, () =>
          useCases.contactRepository.replace(name('lead-7'), [name('impl-7')]),
        );
        return outcomeOf(useCases, sendFrom('lead-7', ['coordinator']));
      }),
    );

    expect(transactions).toEqual([1]);
    expect(outcomes).toEqual(
      transactions.map(() =>
        refused(
          'recipient_not_contact',
          'You can send only to your contacts (impl-7): "coordinator" is not one of them.',
        ),
      ),
    );
  });

  // What setting an agent's contacts to lead-8 writes, committed over the send's transaction.
  const scopeWithLead8 = (useCases: UseCases, agent: string) => async () => {
    await useCases.contactRepository.replace(name(agent), [name('lead-8')]);
    await useCases.contactRepository.scope([name(agent), name('lead-8')]);
  };

  const interleavedOutcomes = async (agent: string) => {
    const dryRun = await createUseCases();
    await dryRun.sendMessage.execute(sendFrom('free-1', ['free-2']));
    const transactions = Array.from({ length: dryRun.transaction.opened }, (_, index) => index + 1);
    const outcomes = await Promise.all(
      transactions.map(async (before) => {
        const useCases = await createUseCases();
        useCases.transaction.interleave(before, scopeWithLead8(useCases, agent));
        return outcomeOf(useCases, sendFrom('free-1', ['free-2']));
      }),
    );
    return { transactions, outcomes };
  };

  it('refuses a send from an agent that is not scoped when a set scoping it commits before any transaction it opens', async () => {
    const { transactions, outcomes } = await interleavedOutcomes('free-1');

    expect(transactions).toEqual([1]);
    expect(outcomes).toEqual(
      transactions.map(() =>
        refused(
          'recipient_not_contact',
          'You can send only to your contacts (lead-8): "free-2" is not one of them.',
        ),
      ),
    );
  });

  it('refuses a send to an agent that is not scoped when a set scoping it commits before any transaction the send opens', async () => {
    const { transactions, outcomes } = await interleavedOutcomes('free-2');

    expect(transactions).toEqual([1]);
    expect(outcomes).toEqual(transactions.map(() => unknown('free-2')));
  });

  it('lets a question asked within contacts be answered after the operator split the pair', async () => {
    const { setContacts, messageRepository, sendMessage, replyToMessage } = await createUseCases();
    const [question] = await sendMessage.execute({
      ...sendFrom('lead-7', ['impl-7']),
      kind: 'question',
      body: 'Which parser?',
    });
    await setContacts.execute('lead-7', ['coordinator']);

    const answer = await replyToMessage.execute({
      replier: 'impl-7',
      token: tokenOf('impl-7'),
      message: question.id,
      kind: 'answer',
      body: 'The streaming one.',
    });

    const asked = await messageRepository.findById(MessageId.fromPrimitives(question.id));
    expect(answer.to).toBe('lead-7');
    expect(asked.getOrThrow().toPrimitives().question).toEqual({
      state: 'answered',
      answer: answer.id,
    });
  });
});
