import { describe, expect, it } from 'bun:test';
import type { Hook } from '@/messaging/domain/value-objects/Hook';
import { HookSet, type HookTable } from '@/messaging/domain/value-objects/HookSet';
import type { DomainError } from '@/shared/domain/DomainError';

const loopGuardReason =
  'These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.';

const refusalsOf = (tables: HookTable[]): DomainError[] => {
  const creation = HookSet.create(tables);
  return 'refusals' in creation ? creation.refusals : [];
};

const placesOf = (tables: HookTable[]): Record<string, string | number>[] =>
  refusalsOf(tables).map(({ code, details }) => ({ code, ...details }));

const hookSetOf = (tables: HookTable[]): HookSet => {
  const creation = HookSet.create(tables);
  if ('refusals' in creation) {
    throw new Error(creation.refusals.map((refusal) => refusal.message).join('\n'));
  }
  return creation.hookSet;
};

const namesOf = (hooks: Hook[]) => hooks.map((hook) => hook.name.value);

const refusing = { on: 'send', decide: 'refuse', reason: 'No.' };
const command = { on: 'send', run: ['check'] };

describe('HookSet.create', () => {
  it('holds only the default loop-guard, first in deliver, for a file with no hooks', () => {
    const hookSet = hookSetOf([]);

    const [loopGuard] = hookSet.chainOf('deliver');

    expect(hookSet.chainOf('send')).toEqual([]);
    expect(namesOf(hookSet.chainOf('deliver'))).toEqual(['loop-guard']);
    expect(loopGuard?.toPrimitives()).toEqual({
      name: 'loop-guard',
      on: 'deliver',
      decide: 'hold',
      reason: loopGuardReason,
      rate: { messages: 60, seconds: 600 },
      tellSender: true,
      isDefault: true,
    });
  });

  it('refuses a name already taken by an earlier hook, on the later one', () => {
    const tables = [
      { name: 'scan', ...refusing },
      { name: 'scan', ...refusing },
    ];

    expect(placesOf(tables)).toEqual([{ code: 'invalid_argument', hook: 1, key: 'name' }]);
  });

  it.each(['Scan', '9scan', 'scan-', 'a'.repeat(33), ''])(
    'refuses the name %p by the agent-name rule',
    (name) => {
      expect(placesOf([{ name, ...refusing }])).toEqual([
        { code: 'invalid_argument', hook: 0, key: 'name' },
      ]);
    },
  );

  it('refuses a hook with neither on nor off', () => {
    expect(placesOf([{ name: 'scan', decide: 'refuse', reason: 'No.' }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'on' },
    ]);
  });

  it('refuses a hook point that does not exist', () => {
    expect(placesOf([{ name: 'scan', ...refusing, on: 'arrive' }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'on' },
    ]);
  });

  it('accepts a command hook at an audit point', () => {
    const tables = [{ name: 'log', on: 'sent', run: ['log'] }];

    expect(placesOf(tables)).toEqual([]);
  });

  it('refuses a hook that both runs a command and decides itself', () => {
    expect(placesOf([{ name: 'scan', ...command, decide: 'accept' }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'run' },
    ]);
  });

  it('refuses a hook that neither runs a command nor decides', () => {
    expect(placesOf([{ name: 'scan', on: 'send' }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'decide' },
    ]);
  });

  it.each([
    ['allow, which only a command hook answers', { on: 'send', decide: 'allow' }],
    ['hold on send', { on: 'send', decide: 'hold', reason: 'Wait.' }],
    ['a decision at an audit point', { on: 'sent', decide: 'accept' }],
  ])('refuses %s', (_, table) => {
    expect(placesOf([{ name: 'scan', ...table }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'decide' },
    ]);
  });

  it.each([
    ['with accept', { on: 'send', decide: 'accept', reason: 'Trusted.' }],
    ['with run', { ...command, reason: 'Checked.' }],
    ['with refuse but missing', { on: 'send', decide: 'refuse' }],
    ['with hold but missing', { on: 'deliver', decide: 'hold' }],
    ['made only of control characters', { on: 'send', decide: 'refuse', reason: '\n\t\u0007' }],
  ])('refuses a reason %s', (_, table) => {
    expect(placesOf([{ name: 'scan', ...table }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'reason' },
    ]);
  });

  it('cuts a long reason to 500 code units, never inside a surrogate pair', () => {
    const reason = `${'a'.repeat(499)}😀${'b'.repeat(99)}`;

    const [hook] = hookSetOf([{ name: 'scan', on: 'send', decide: 'refuse', reason }]).chainOf(
      'send',
    );

    expect(hook?.toPrimitives().reason).toBe('a'.repeat(499));
  });

  it('cuts a reason of 600 code units to 500', () => {
    const [hook] = hookSetOf([
      { name: 'scan', on: 'send', decide: 'refuse', reason: 'a'.repeat(600) },
    ]).chainOf('send');

    expect(hook?.toPrimitives().reason).toBe('a'.repeat(500));
  });

  it('turns the line breaks and control characters of a reason into spaces', () => {
    const [hook] = hookSetOf([
      { name: 'scan', on: 'send', decide: 'refuse', reason: 'Line one.\r\nLine\ttwo.' },
    ]).chainOf('send');

    expect(hook?.toPrimitives().reason).toBe('Line one.  Line two.');
  });

  it.each([
    ['tell_sender', { tell_sender: true }],
    ['on_failure', { on_failure: 'open' }],
  ])('refuses %s at an audit point', (key, extra) => {
    expect(placesOf([{ name: 'log', on: 'sent', run: ['log'], ...extra }])).toEqual([
      { code: 'invalid_argument', hook: 0, key },
    ]);
  });

  it.each([
    ['timeout_ms', { timeout_ms: 1000 }],
    ['on_failure', { on_failure: 'open' }],
  ])('refuses %s on a hook that decides itself', (key, extra) => {
    expect(placesOf([{ name: 'scan', ...refusing, ...extra }])).toEqual([
      { code: 'invalid_argument', hook: 0, key },
    ]);
  });

  it('refuses an on_failure other than closed or open', () => {
    expect(placesOf([{ name: 'scan', ...command, on_failure: 'shut' }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'on_failure' },
    ]);
  });

  it.each(['closed', 'open'])('accepts on_failure = %p on a gate command hook', (onFailure) => {
    expect(placesOf([{ name: 'scan', ...command, on_failure: onFailure }])).toEqual([]);
  });

  it('refuses a bad name on a table that turns a hook off, under name', () => {
    expect(placesOf([{ name: 'Loop-guard', off: true }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'name' },
      { code: 'invalid_argument', hook: 0, key: 'off' },
    ]);
  });

  it('refuses a rate on a command hook', () => {
    const tables = [{ name: 'scan', ...command, rate: { messages: 1, seconds: 1 } }];

    expect(placesOf(tables)).toEqual([{ code: 'invalid_argument', hook: 0, key: 'rate' }]);
  });

  it.each([0, 30_001, 1.5])('refuses a timeout_ms of %p', (timeout) => {
    expect(placesOf([{ name: 'scan', ...command, timeout_ms: timeout }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'timeout_ms' },
    ]);
  });

  it.each([1, 30_000])('accepts a timeout_ms of %p', (timeout) => {
    expect(placesOf([{ name: 'scan', ...command, timeout_ms: timeout }])).toEqual([]);
  });

  it.each([
    { messages: 0, seconds: 600 },
    { messages: 10_001, seconds: 600 },
    { messages: 1.5, seconds: 600 },
    { messages: 60, seconds: 0 },
    { messages: 60, seconds: 86_401 },
  ])('refuses the rate %p', (rate) => {
    expect(placesOf([{ name: 'scan', ...refusing, rate }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'rate' },
    ]);
  });

  it.each([
    { messages: 1, seconds: 1 },
    { messages: 10_000, seconds: 86_400 },
  ])('accepts the rate %p', (rate) => {
    expect(placesOf([{ name: 'scan', ...refusing, rate }])).toEqual([]);
  });

  it('accepts nine gate command hooks of the default timeout, 45,000 ms in all', () => {
    const tables = Array.from({ length: 9 }, (_, index) => ({ name: `scan-${index}`, ...command }));

    expect(placesOf(tables)).toEqual([]);
  });

  it('refuses the tenth gate command hook of the default timeout, past 45,000 ms', () => {
    const tables = Array.from({ length: 10 }, (_, index) => ({
      name: `scan-${index}`,
      ...command,
    }));

    expect(placesOf(tables)).toEqual([{ code: 'invalid_argument', hook: 9, key: 'timeout_ms' }]);
  });

  it('refuses the hook where the gate timeouts first pass 45,000 ms, counting no audit or built-in hook', () => {
    const tables = [
      { name: 'slow', ...command, timeout_ms: 30_000 },
      { name: 'log', on: 'sent', run: ['log'], timeout_ms: 30_000 },
      { name: 'trusted', on: 'send', decide: 'accept' },
      { name: 'scan-0', on: 'deliver', run: ['check'] },
      { name: 'scan-1', ...command },
      { name: 'scan-2', on: 'deliver', run: ['check'] },
      { name: 'scan-3', ...command },
    ];

    const refusals = refusalsOf(tables);

    expect(placesOf(tables)).toEqual([{ code: 'invalid_argument', hook: 6, key: 'timeout_ms' }]);
    expect(refusals[0]?.message).toBe(
      'hook[6].timeout_ms takes the gate command hooks past 45000 ms in all.',
    );
  });

  it('refuses a timeout out of range once, counting it as the default in the sum', () => {
    const tables = [
      { name: 'slow', ...command, timeout_ms: 50_000 },
      ...Array.from({ length: 8 }, (_, index) => ({ name: `scan-${index}`, ...command })),
    ];

    expect(placesOf(tables)).toEqual([{ code: 'invalid_argument', hook: 0, key: 'timeout_ms' }]);
  });

  it.each(['builder-*', 'b*', '*'])('accepts %p as from and to', (pattern) => {
    expect(placesOf([{ name: 'scan', ...refusing, from: pattern, to: pattern }])).toEqual([]);
  });

  it.each(['Builder-*', 'bui*lder', '**', '-*', 'Builder'])(
    'refuses %p as from, and as to',
    (pattern) => {
      const tables = [
        { name: 'scan', ...refusing, from: pattern },
        { name: 'check', ...refusing, to: pattern },
      ];

      expect(placesOf(tables)).toEqual([
        { code: 'invalid_argument', hook: 0, key: 'from' },
        { code: 'invalid_argument', hook: 1, key: 'to' },
      ]);
    },
  );

  it('refuses a kind that does not exist', () => {
    expect(placesOf([{ name: 'scan', ...refusing, kind: 'memo' }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'kind' },
    ]);
  });

  it('turns the default loop-guard off', () => {
    const hookSet = hookSetOf([{ name: 'loop-guard', off: true }]);

    expect([...hookSet.chainOf('send'), ...hookSet.chainOf('deliver')]).toEqual([]);
  });

  it.each([
    ['off = false', { name: 'loop-guard', off: false }],
    ['off with another key', { name: 'loop-guard', off: true, on: 'deliver' }],
    ['off for a name no default hook has', { name: 'scan', off: true }],
  ])('refuses %s', (_, table) => {
    expect(placesOf([table])).toEqual([{ code: 'invalid_argument', hook: 0, key: 'off' }]);
  });

  it('puts a file hook named loop-guard at its own place, replacing the default', () => {
    const hookSet = hookSetOf([
      { name: 'trusted', on: 'deliver', decide: 'accept', from: 'lead' },
      {
        name: 'loop-guard',
        on: 'deliver',
        decide: 'hold',
        reason: 'Loop.',
        rate: { messages: 3, seconds: 600 },
      },
    ]);

    const chain = hookSet.chainOf('deliver');

    expect(namesOf(chain)).toEqual(['trusted', 'loop-guard']);
    expect(chain[1]?.toPrimitives()).toMatchObject({ reason: 'Loop.', isDefault: false });
  });

  it('gives every refusal of several broken hooks, in hook order', () => {
    const tables = [
      { name: 'one', on: 'send', decide: 'allow' },
      { name: 'two', on: 'arrive', decide: 'accept' },
      { name: 'three', ...refusing, kind: 'memo' },
    ];

    expect(placesOf(tables)).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'decide' },
      { code: 'invalid_argument', hook: 1, key: 'on' },
      { code: 'invalid_argument', hook: 2, key: 'kind' },
    ]);
  });

  it('puts the refusals over the whole set in hook order too', () => {
    const tables = [
      { name: 'one', on: 'send', decide: 'allow' },
      { name: 'one', ...refusing },
      { name: 'three', ...refusing, kind: 'memo' },
      { name: 'slow', ...command, timeout_ms: 30_000 },
      { name: 'slower', on: 'deliver', run: ['check'], timeout_ms: 30_000 },
      { name: 'six', ...refusing, to: '**' },
    ];

    const refusals = refusalsOf(tables);

    expect(placesOf(tables)).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'decide' },
      { code: 'invalid_argument', hook: 1, key: 'name' },
      { code: 'invalid_argument', hook: 2, key: 'kind' },
      { code: 'invalid_argument', hook: 4, key: 'timeout_ms' },
      { code: 'invalid_argument', hook: 5, key: 'to' },
    ]);
    expect(refusals[1]?.message).toBe('hook[1].name "one" is already the name of hook[0].');
  });

  it('refuses only the decision, not its reason, when decide takes no value it knows', () => {
    expect(placesOf([{ name: 'scan', on: 'send', decide: 'allow', reason: 'Fine.' }])).toEqual([
      { code: 'invalid_argument', hook: 0, key: 'decide' },
    ]);
  });

  it('turns loop-guard off when the other keys of its table are only absent', () => {
    const hookSet = hookSetOf([{ name: 'loop-guard', off: true, on: undefined, run: undefined }]);

    expect(hookSet.chainOf('deliver')).toEqual([]);
  });

  it('words each refusal by the hook and key it names', () => {
    const [refusal] = refusalsOf([{ name: 'scan', ...refusing, kind: 'memo' }]);

    expect(refusal?.message).toMatch(/^hook\[0\]\.kind \S.*\.$/);
  });
});

describe('The audit hooks of a hook set', () => {
  it('are every audit hook in file order, whatever its point, and no gate hook', () => {
    const hookSet = hookSetOf([
      { name: 'reads', on: 'read', run: ['/bin/log'] },
      { name: 'scan', on: 'send', run: ['/bin/scan'] },
      { name: 'sends', on: 'sent', run: ['/bin/log'] },
      { name: 'review', on: 'deliver', decide: 'hold', reason: 'Check it.' },
      { name: 'holds', on: 'held', run: ['/bin/log'] },
    ]);

    expect(namesOf(hookSet.auditHooks())).toEqual(['reads', 'sends', 'holds']);
  });

  it('are none in a set with gate hooks alone', () => {
    const hookSet = hookSetOf([{ name: 'scan', on: 'send', run: ['/bin/scan'] }]);

    expect(hookSet.auditHooks()).toEqual([]);
  });
});

describe('The tell_sender of a hook', () => {
  it.each([
    ['true on send by default', { on: 'send' }, true],
    ['false on deliver by default', { on: 'deliver' }, false],
    ['true on deliver when the file sets it', { on: 'deliver', tell_sender: true }, true],
    ['false on send when the file sets it', { on: 'send', tell_sender: false }, false],
  ])('is %s', (_, table, tellSender) => {
    const hookSet = hookSetOf([{ name: 'scan', decide: 'accept', ...table }]);

    const hook = hookSet
      .chainOf(table.on === 'send' ? 'send' : 'deliver')
      .find(({ name }) => name.value === 'scan');

    expect(hook?.toPrimitives().tellSender).toBe(tellSender);
  });

  it('is true on a file hook named loop-guard', () => {
    const hookSet = hookSetOf([
      { name: 'loop-guard', on: 'deliver', decide: 'hold', reason: 'Loop.' },
    ]);

    const [hook] = hookSet.chainOf('deliver');

    expect(hook?.toPrimitives().tellSender).toBe(true);
  });
});

describe('The refusals of HookSet.create', () => {
  const gate = { on: 'send', decide: 'refuse', reason: 'No.' };

  it.each([
    [
      { ...gate, name: 'Scan' },
      'hook[0].name "Scan" is not a valid hook name: use 1 to 32 lowercase letters, digits and "-", starting with a letter and not ending with "-".',
    ],
    [
      { name: 'scan', decide: 'accept' },
      'hook[0].on is missing: name the hook point, send, deliver or an audit point.',
    ],
    [
      { name: 'scan', on: 'arrive', decide: 'accept' },
      'hook[0].on must be send, deliver, or an audit point: sent, refused, held, released, rejected, read, acknowledged.',
    ],
    [
      { name: 'scan', on: 'send', run: ['check'], decide: 'accept' },
      'hook[0].run cannot go with decide: a hook runs a command or decides itself, not both.',
    ],
    [
      { name: 'scan', on: 'send' },
      'hook[0].decide is missing: give run, a program to run, or decide, accept, refuse or hold.',
    ],
    [
      { name: 'scan', on: 'send', decide: 'allow' },
      'hook[0].decide must be accept, refuse or hold.',
    ],
    [
      { name: 'scan', on: 'sent', decide: 'accept' },
      'hook[0].decide is for gates only: an audit hook runs a command.',
    ],
    [
      { name: 'scan', on: 'send', decide: 'hold', reason: 'Wait.' },
      'hook[0].decide cannot be hold on send: refuse instead.',
    ],
    [
      { name: 'scan', on: 'send', decide: 'accept', reason: 'Fine.' },
      'hook[0].reason goes only with decide = "refuse" or "hold".',
    ],
    [
      { name: 'scan', on: 'send', decide: 'refuse' },
      'hook[0].reason is missing or empty: say why the hook refuses or holds.',
    ],
    [
      { name: 'scan', on: 'sent', run: ['log'], tell_sender: true },
      'hook[0].tell_sender is for gates only.',
    ],
    [
      { ...gate, name: 'scan', on_failure: 'open' },
      'hook[0].on_failure goes only with run, on a gate.',
    ],
    [
      { name: 'scan', on: 'send', run: ['check'], on_failure: 'shut' },
      'hook[0].on_failure must be closed or open.',
    ],
    [{ ...gate, name: 'scan', timeout_ms: 1000 }, 'hook[0].timeout_ms goes only with run.'],
    [
      { name: 'scan', on: 'send', run: ['check'], timeout_ms: 0 },
      'hook[0].timeout_ms must be a whole number from 1 to 30000.',
    ],
    [
      { name: 'scan', on: 'send', run: ['check'], rate: { messages: 1, seconds: 1 } },
      'hook[0].rate goes only with decide.',
    ],
    [
      { ...gate, name: 'scan', rate: { messages: 0, seconds: 1 } },
      'hook[0].rate must hold whole numbers: messages from 1 to 10000, seconds from 1 to 86400.',
    ],
    [
      { ...gate, name: 'scan', from: '**' },
      'hook[0].from must be an agent name, with a trailing * allowed: "**" is not.',
    ],
    [
      { ...gate, name: 'scan', kind: 'memo' },
      'hook[0].kind must be note, question, answer or result.',
    ],
    [{ name: 'loop-guard', off: false }, 'hook[0].off takes only true.'],
    [
      { name: 'loop-guard', off: true, on: 'deliver' },
      'hook[0].off goes alone with the name of a default hook.',
    ],
    [
      { name: 'scan', off: true },
      'hook[0].off names no default hook: the default hooks are loop-guard.',
    ],
  ])('words the refusal of %p as %p', (table, message) => {
    expect(refusalsOf([table]).map((refusal) => refusal.message)).toEqual([message]);
  });
});
