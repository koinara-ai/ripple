import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';

const createUseCases = () => {
  const retired = Agent.register(AgentName.create('retired'), 'hash-retired');
  retired.remove();
  return inMemoryUseCases({
    agentRepository: new InMemoryAgentRepository([
      ...['coordinator', 'lead-7', 'impl-7', 'lead-8'].map((name) =>
        Agent.register(AgentName.create(name), `hash-${name}`),
      ),
      retired,
    ]),
  });
};

const unscoped = (name: string) => ({ name, scoped: false, contacts: [] });

describe('Setting an agent contacts', () => {
  it('makes each contact mutual and scopes both sides, showing the contacts in name order', async () => {
    const { setContacts, showContacts } = createUseCases();

    await setContacts.execute('lead-7', ['impl-7', 'coordinator']);

    expect(
      await Promise.all(
        ['lead-7', 'impl-7', 'coordinator', 'lead-8'].map((name) => showContacts.execute(name)),
      ),
    ).toEqual([
      { name: 'lead-7', scoped: true, contacts: ['coordinator', 'impl-7'] },
      { name: 'impl-7', scoped: true, contacts: ['lead-7'] },
      { name: 'coordinator', scoped: true, contacts: ['lead-7'] },
      unscoped('lead-8'),
    ]);
  });

  it('keeps a former contact scoped, with none left, when another agent drops its last pair', async () => {
    const { setContacts, showContacts } = createUseCases();
    await setContacts.execute('coordinator', ['lead-7', 'lead-8']);

    await setContacts.execute('coordinator', ['lead-7']);

    expect(await showContacts.execute('lead-8')).toEqual({
      name: 'lead-8',
      scoped: true,
      contacts: [],
    });
  });

  it('clears only the agent given no contacts, keeping its former contacts scoped', async () => {
    const { setContacts, showContacts } = createUseCases();
    await setContacts.execute('lead-7', ['impl-7', 'coordinator']);

    await setContacts.execute('lead-7', []);

    expect(
      await Promise.all(['lead-7', 'impl-7'].map((name) => showContacts.execute(name))),
    ).toEqual([unscoped('lead-7'), { name: 'impl-7', scoped: true, contacts: [] }]);
  });

  it('changes nothing when set again with the same contacts', async () => {
    const { setContacts, showContacts } = createUseCases();
    await setContacts.execute('lead-7', ['impl-7']);

    await setContacts.execute('lead-7', ['impl-7']);

    expect(await showContacts.execute('lead-7')).toEqual({
      name: 'lead-7',
      scoped: true,
      contacts: ['impl-7'],
    });
  });

  it('accepts a removed agent as a contact', async () => {
    const { setContacts, showContacts } = createUseCases();

    await setContacts.execute('lead-7', ['retired']);

    expect(await showContacts.execute('retired')).toEqual({
      name: 'retired',
      scoped: true,
      contacts: ['lead-7'],
    });
  });

  it('refuses an agent no one has, well formed or not, changing nothing', async () => {
    const { setContacts, showContacts } = createUseCases();
    const names = ['nobody', 'Not-A-Name'];

    const outcomes = await Promise.all(
      names.map((name) =>
        setContacts.execute(name, ['impl-7']).then(
          () => 'accepted',
          (error) => ({ code: error.code, message: error.message }),
        ),
      ),
    );

    expect(outcomes).toEqual(
      names.map((name) => ({
        code: 'agent_unknown',
        message: `No agent is named "${name}". ripple agent list shows the agents.`,
      })),
    );
    expect(await showContacts.execute('impl-7')).toEqual(unscoped('impl-7'));
  });

  it('refuses a contact no agent has, found after a known one, keeping the old pairs', async () => {
    const { setContacts, showContacts } = createUseCases();
    await setContacts.execute('lead-7', ['coordinator']);

    const set = setContacts.execute('lead-7', ['impl-7', 'nobody']);

    await expect(set).rejects.toMatchObject({
      code: 'agent_unknown',
      message: 'No agent is named "nobody". ripple agent list shows the agents.',
    });
    expect(
      await Promise.all(['lead-7', 'impl-7'].map((name) => showContacts.execute(name))),
    ).toEqual([{ name: 'lead-7', scoped: true, contacts: ['coordinator'] }, unscoped('impl-7')]);
  });

  it('refuses the agent among its own contacts, changing nothing', async () => {
    const { setContacts, showContacts } = createUseCases();

    const set = setContacts.execute('lead-7', ['impl-7', 'lead-7']);

    await expect(set).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'contacts' },
      message: 'contacts names lead-7 itself: an agent is always within its own reach.',
    });
    expect(await showContacts.execute('lead-7')).toEqual(unscoped('lead-7'));
  });

  it('refuses a contact named twice, changing nothing', async () => {
    const { setContacts, showContacts } = createUseCases();

    const set = setContacts.execute('lead-7', ['impl-7', 'coordinator', 'impl-7']);

    await expect(set).rejects.toMatchObject({
      code: 'invalid_argument',
      details: { argument: 'contacts' },
      message: 'contacts names impl-7 twice.',
    });
    expect(await showContacts.execute('impl-7')).toEqual(unscoped('impl-7'));
  });
});

describe('Showing an agent contacts', () => {
  it('refuses an agent no one has', async () => {
    const { showContacts } = createUseCases();

    const shown = showContacts.execute('nobody');

    await expect(shown).rejects.toMatchObject({ code: 'agent_unknown' });
  });
});
