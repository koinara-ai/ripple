import { describe, expect, it } from 'bun:test';
import { HookName } from '@/messaging/domain/value-objects/HookName';

describe('HookName', () => {
  it.each(['scan', 'loop-guard', 'a', `a${'b'.repeat(31)}`])(
    'takes %p, by the agent-name rule',
    (text) => {
      expect(HookName.parse(text).getOrThrow().toPrimitives()).toBe(text);
    },
  );

  it.each(['Scan', '9scan', 'scan-', 'a'.repeat(33), ''])('refuses %p', (text) => {
    expect(HookName.parse(text).isNone()).toBe(true);
  });

  it('is equal only to the same name', () => {
    const scan = HookName.fromPrimitives('scan');

    expect(scan.equals(HookName.fromPrimitives('scan'))).toBe(true);
    expect(scan.equals(HookName.fromPrimitives('scan-2'))).toBe(false);
  });
});
