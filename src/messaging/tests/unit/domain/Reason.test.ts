import { describe, expect, it } from 'bun:test';
import { Reason } from '@/messaging/domain/value-objects/Reason';

const textOf = (text: string) => Reason.parse(text).map((reason) => reason.toPrimitives());

describe('A reason', () => {
  it.each([
    ['a line feed and a tab', 'One.\nTwo\tthree.', 'One. Two three.'],
    ['a line and a paragraph separator', 'One. Two. Three.', 'One. Two. Three.'],
    ['a lone surrogate, made well-formed', '\uD800 bad', '� bad'],
  ])('turns %s into what a reader can read', (_, text, read) => {
    expect(textOf(text).getOrThrow()).toBe(read);
  });

  it.each([
    ['600 code units', 'a'.repeat(600), 'a'.repeat(500)],
    ['a surrogate pair across the cut', `${'a'.repeat(499)}😀b`, 'a'.repeat(499)],
    ['a lone surrogate first', `\uD800${'b'.repeat(600)}`, `�${'b'.repeat(499)}`],
  ])('is cut to 500 code units at most: %s', (_, text, cut) => {
    expect(textOf(text).getOrThrow()).toBe(cut);
  });

  it.each(['', '   ', '\n\t\u0007', ' '])('is no reason when it holds nothing but %p', (text) => {
    expect(Reason.parse(text).isNone()).toBe(true);
  });
});
