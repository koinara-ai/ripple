import { describe, expect, it } from 'bun:test';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';

const listed = (tables: HookTable[]) =>
  inMemoryUseCases({ hookSet: hookSetOf(tables) }).listHooks.execute();

describe('The operator listing the hooks', () => {
  it('lists the default loop-guard alone when the file declares none', () => {
    const answer = listed([]);

    expect(answer).toEqual({
      hooks: [
        {
          name: 'loop-guard',
          on: 'deliver',
          decide: 'hold',
          reason:
            'These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.',
          rate: { messages: 60, seconds: 600 },
          tell_sender: true,
          default: true,
        },
      ],
    });
  });

  it('lists the send chain, then the deliver chain, each key only when it has a value', () => {
    const hooks = listed([
      { name: 'review', on: 'deliver', kind: 'result', decide: 'hold', reason: 'Check it.' },
      { name: 'trusted', on: 'send', from: 'lead', to: 'builder-*', decide: 'accept' },
    ]).hooks;

    expect(hooks).toEqual([
      {
        name: 'trusted',
        on: 'send',
        from: 'lead',
        to: 'builder-*',
        decide: 'accept',
        tell_sender: true,
        default: false,
      },
      expect.objectContaining({ name: 'loop-guard', default: true }),
      {
        name: 'review',
        on: 'deliver',
        kind: 'result',
        decide: 'hold',
        reason: 'Check it.',
        tell_sender: false,
        default: false,
      },
    ]);
    expect(JSON.stringify(hooks[0])).toBe(
      '{"name":"trusted","on":"send","from":"lead","to":"builder-*","decide":"accept","tell_sender":true,"default":false}',
    );
  });

  it('lists a file hook that replaces loop-guard as no default, at its own place', () => {
    const hooks = listed([
      { name: 'review', on: 'deliver', decide: 'hold', reason: 'Check it.' },
      {
        name: 'loop-guard',
        on: 'deliver',
        decide: 'hold',
        reason: 'Loop.',
        rate: { messages: 3, seconds: 60 },
      },
    ]).hooks;

    expect(hooks.map(({ name, default: isDefault }) => [name, isDefault])).toEqual([
      ['review', false],
      ['loop-guard', false],
    ]);
  });

  it('lists nothing once loop-guard is off and the file declares no other hook', () => {
    const answer = listed([{ name: 'loop-guard', off: true }]);

    expect(answer).toEqual({ hooks: [] });
  });

  it("lists a hook's own tell_sender over the default of its gate", () => {
    const hooks = listed([
      { name: 'outside', on: 'send', decide: 'refuse', reason: 'No.', tell_sender: false },
      { name: 'review', on: 'deliver', decide: 'hold', reason: 'Check it.', tell_sender: true },
    ]).hooks;

    expect(hooks.map(({ name, tell_sender }) => [name, tell_sender])).toEqual([
      ['outside', false],
      ['loop-guard', true],
      ['review', true],
    ]);
  });
});
