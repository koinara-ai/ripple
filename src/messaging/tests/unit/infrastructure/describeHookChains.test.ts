import { describe, expect, it } from 'bun:test';
import { describeHookChains } from '@/messaging/infrastructure/cli/describeHookChains';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';

describe('The startup lines of the hook chains', () => {
  it('names the default deliver hook alone when the file declares none', () => {
    const lines = describeHookChains(hookSetOf([]));

    expect(lines).toEqual(['No send hooks.', 'Deliver hooks: loop-guard.']);
  });

  it('names each chain in its order', () => {
    const hookSet = hookSetOf([
      { name: 'outside', on: 'send', to: 'external-*', decide: 'refuse', reason: 'No.' },
      { name: 'trusted', on: 'send', from: 'lead', decide: 'accept' },
      { name: 'review', on: 'deliver', kind: 'result', decide: 'hold', reason: 'Check it.' },
    ]);

    const lines = describeHookChains(hookSet);

    expect(lines).toEqual(['Send hooks: outside, trusted.', 'Deliver hooks: loop-guard, review.']);
  });

  it('says there are no deliver hooks once loop-guard is off', () => {
    const lines = describeHookChains(hookSetOf([{ name: 'loop-guard', off: true }]));

    expect(lines).toEqual(['No send hooks.', 'No deliver hooks.']);
  });

  it('names the audit hooks in file order after the deliver line', () => {
    const hookSet = hookSetOf([
      { name: 'audit-read', on: 'read', run: ['/bin/log'] },
      { name: 'audit-sent', on: 'sent', run: ['/bin/log'] },
    ]);

    const lines = describeHookChains(hookSet);

    expect(lines).toEqual([
      'No send hooks.',
      'Deliver hooks: loop-guard.',
      'Audit hooks: audit-read, audit-sent.',
    ]);
  });
});
