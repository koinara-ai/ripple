import { describe, expect, it } from 'bun:test';
import { Address } from '@/messaging/domain/value-objects/Address';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Reach } from '@/messaging/domain/value-objects/Reach';
import { refusalOf } from './refusalOf';

// A hierarchy and a free pair on one daemon: lead-7 with its coordinator and impl-7, lead-8
// scoped with its last contact dropped, and free-1 and free-2 not scoped.
const contactsOf: Record<string, string[]> = {
  'lead-7': ['coordinator', 'impl-7'],
  coordinator: ['lead-7'],
  'impl-7': ['lead-7'],
  'lead-8': [],
};
const scoped = Object.keys(contactsOf);
const everyone = [...scoped, 'free-1', 'free-2'];

const names = (texts: string[]) => texts.map((text) => AgentName.create(text));

const reachOf = (caller: string) => {
  const contacts = contactsOf[caller];
  return contacts === undefined
    ? Reach.ofUnscoped(names(scoped))
    : Reach.ofScoped(AgentName.create(caller), names(contacts));
};

const addressed = (caller: string, to: string) =>
  refusalOf(() => reachOf(caller).checkAddressed(Address.create(to)));

const outsideContacts = (to: string) => ({
  refusal: 'recipient_not_contact',
  message: `You can send only to your contacts (coordinator, impl-7): "${to}" is not one of them.`,
});

const unknown = (to: string) => ({
  refusal: 'recipient_unknown',
  message: `No agent is named "${to}". Call agents for the names you can send to.`,
});

describe('Reach', () => {
  it('lets an agent address only the agents within its reach, as the reach rule says', () => {
    const pairs: [string, string][] = [
      ['lead-7', 'coordinator'],
      ['lead-7', 'lead-8'],
      ['lead-7', 'free-1'],
      ['lead-7', 'lead-7'],
      ['lead-8', 'lead-7'],
      ['lead-8', 'lead-8'],
      ['free-1', 'free-2'],
      ['free-1', 'lead-7'],
      ['free-1', 'lead-8'],
      ['free-1', 'free-1'],
    ];

    const outcomes = pairs.map(([caller, to]) => [caller, to, addressed(caller, to)]);

    const accepted = { refusal: 'accepted' };
    expect(outcomes).toEqual([
      ['lead-7', 'coordinator', accepted],
      ['lead-7', 'lead-8', outsideContacts('lead-8')],
      ['lead-7', 'free-1', outsideContacts('free-1')],
      ['lead-7', 'lead-7', accepted],
      [
        'lead-8',
        'lead-7',
        {
          refusal: 'recipient_not_contact',
          message: 'You have no contacts, so you cannot send to "lead-7" or any other agent.',
        },
      ],
      ['lead-8', 'lead-8', accepted],
      ['free-1', 'free-2', accepted],
      ['free-1', 'lead-7', unknown('lead-7')],
      ['free-1', 'lead-8', unknown('lead-8')],
      ['free-1', 'free-1', accepted],
    ]);
  });

  it('refuses a scoped agent a name no agent has as outside its contacts, well formed or not', () => {
    const addresses = ['nobody', 'Not-A-Name'];

    const refusals = addresses.map((to) => addressed('lead-7', to));

    expect(refusals).toEqual(addresses.map(outsideContacts));
  });

  it('leaves a name no agent has to the lookup for an agent that is not scoped', () => {
    const outcome = addressed('free-1', 'nobody');

    expect(outcome).toEqual({ refusal: 'accepted' });
  });

  it('shows a scoped agent itself and its contacts, and any other agent every agent not scoped', () => {
    const seen = ['lead-7', 'lead-8', 'free-1'].map((caller) =>
      names(everyone)
        .filter((agent) => reachOf(caller).sees(agent))
        .map((agent) => agent.value),
    );

    expect(seen).toEqual([['lead-7', 'coordinator', 'impl-7'], ['lead-8'], ['free-1', 'free-2']]);
  });

  it('shows and admits every agent when no agent is scoped', () => {
    const reach = Reach.ofUnscoped([]);

    const outcomes = names(['coordinator', 'builder-1']).map((agent) => [
      reach.sees(agent),
      refusalOf(() => reach.checkAddressed(Address.create(agent.value))).refusal,
    ]);

    expect(outcomes).toEqual([
      [true, 'accepted'],
      [true, 'accepted'],
    ]);
  });

  it('gives the refusal of an address outside its reach, and none inside it', () => {
    const reach = Reach.ofScoped(AgentName.create('lead'), [AgentName.create('builder')]);

    const inside = reach.refusalOf(Address.create('builder'));
    const outside = reach.refusalOf(Address.create('reviewer'));

    expect(inside.isNone()).toBe(true);
    expect(outside.getOrThrow()).toMatchObject({ code: 'recipient_not_contact' });
  });
});
