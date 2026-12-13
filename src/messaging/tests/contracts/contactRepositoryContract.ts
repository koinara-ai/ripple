import { expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { ContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';

// Every repository holds these agents already, as the store's foreign keys need.
export const contactAgents = ['coordinator', 'impl-7', 'impl-8', 'lead-7', 'lead-8'];

type Repositories = { contacts: ContactRepository; agents: AgentRepository };

const name = (text: string) => AgentName.create(text);

const textsOf = (names: AgentName[]) => names.map((agent) => agent.value);

const contactsOf = async (contacts: ContactRepository, agents: string[]) =>
  Promise.all(agents.map(async (agent) => textsOf(await contacts.findContacts(name(agent)))));

export const contactRepositoryContract = (create: () => Promise<Repositories>) => {
  it('gives an agent no contacts and leaves it unscoped until the operator sets them', async () => {
    const { contacts } = await create();

    const [own, scoped, scopedAgents] = await Promise.all([
      contacts.findContacts(name('lead-7')),
      contacts.isScoped(name('lead-7')),
      contacts.findScoped(),
    ]);

    expect([own, scoped, scopedAgents]).toEqual([[], false, []]);
  });

  it('makes every contact mutual, in name order', async () => {
    const { contacts } = await create();

    await contacts.replace(name('lead-7'), [name('impl-7'), name('coordinator')]);

    expect(await contactsOf(contacts, ['lead-7', 'coordinator', 'impl-7', 'impl-8'])).toEqual([
      ['coordinator', 'impl-7'],
      ['lead-7'],
      ['lead-7'],
      [],
    ]);
  });

  it('replaces every pair the agent was in, and keeps the pairs of other agents', async () => {
    const { contacts } = await create();
    await contacts.replace(name('lead-7'), [name('coordinator'), name('impl-7')]);
    await contacts.replace(name('lead-8'), [name('coordinator')]);

    await contacts.replace(name('lead-7'), [name('impl-8')]);

    expect(
      await contactsOf(contacts, ['lead-7', 'impl-8', 'coordinator', 'impl-7', 'lead-8']),
    ).toEqual([['impl-8'], ['lead-7'], ['lead-8'], [], ['coordinator']]);
  });

  it('drops a pair the other side set when the agent is given new contacts', async () => {
    const { contacts } = await create();
    await contacts.replace(name('coordinator'), [name('lead-7'), name('lead-8')]);

    await contacts.replace(name('lead-7'), [name('impl-7')]);

    expect(await contactsOf(contacts, ['coordinator', 'lead-7', 'impl-7'])).toEqual([
      ['lead-8'],
      ['impl-7'],
      ['lead-7'],
    ]);
  });

  it('clears every pair of an agent given no contacts', async () => {
    const { contacts } = await create();
    await contacts.replace(name('lead-7'), [name('coordinator'), name('impl-7')]);
    await contacts.replace(name('lead-8'), [name('impl-8')]);

    await contacts.replace(name('lead-7'), []);

    expect(await contactsOf(contacts, ['lead-7', 'coordinator', 'impl-7', 'lead-8'])).toEqual([
      [],
      [],
      [],
      ['impl-8'],
    ]);
  });

  it('keeps an agent scoped, once scoped again, until it is unscoped, in name order', async () => {
    const { contacts } = await create();
    await contacts.scope([name('lead-7'), name('coordinator')]);
    await contacts.scope([name('lead-7'), name('impl-7')]);

    await contacts.unscope(name('impl-7'));

    expect(textsOf(await contacts.findScoped())).toEqual(['coordinator', 'lead-7']);
    expect(
      await Promise.all(['lead-7', 'impl-7'].map((agent) => contacts.isScoped(name(agent)))),
    ).toEqual([true, false]);
  });

  it('keeps an agent scoped apart from its pairs', async () => {
    const { contacts } = await create();
    await contacts.scope([name('lead-7'), name('impl-7')]);
    await contacts.replace(name('lead-7'), [name('impl-7')]);

    await contacts.replace(name('lead-7'), []);

    expect(textsOf(await contacts.findScoped())).toEqual(['impl-7', 'lead-7']);
  });

  it('keeps the pairs and the scoped state of an agent that was removed', async () => {
    const { contacts, agents } = await create();
    await contacts.replace(name('lead-7'), [name('impl-7')]);
    await contacts.scope([name('lead-7'), name('impl-7')]);
    const removed = Agent.register(name('impl-7'), 'hash-impl-7');
    removed.remove();

    await agents.save(removed);

    expect(await contactsOf(contacts, ['lead-7', 'impl-7'])).toEqual([['impl-7'], ['lead-7']]);
    expect(await contacts.isScoped(name('impl-7'))).toBe(true);
  });
};
