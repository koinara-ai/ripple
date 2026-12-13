import { describe, expect, it } from 'bun:test';
import { Contacts } from '@/messaging/domain/value-objects/Contacts';
import { refusalOf } from './refusalOf';

describe('Contacts', () => {
  it('accepts any names, none included, and refuses the agent itself or a name twice', () => {
    const cases: [string[], Record<string, unknown>][] = [
      [[], { refusal: 'accepted' }],
      [['impl-7', 'Not-A-Name'], { refusal: 'accepted' }],
      [
        ['impl-7', 'lead-7'],
        {
          refusal: 'invalid_argument',
          argument: 'contacts',
          message: 'contacts names lead-7 itself: an agent is always within its own reach.',
        },
      ],
      [
        ['impl-7', 'coordinator', 'impl-7'],
        {
          refusal: 'invalid_argument',
          argument: 'contacts',
          message: 'contacts names impl-7 twice.',
        },
      ],
    ];

    const outcomes = cases.map(([names]) => refusalOf(() => Contacts.create('lead-7', names)));

    expect(outcomes).toEqual(cases.map(([, outcome]) => outcome));
  });

  it('keeps the names in the order given', () => {
    const contacts = Contacts.create('lead-7', ['impl-7', 'coordinator']);

    const names = contacts.toPrimitives();

    expect(names).toEqual(['impl-7', 'coordinator']);
  });
});
