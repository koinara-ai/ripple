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

  it('makes a format character, such as a right-to-left override, a space', () => {
    expect(textOf('Safe' + '\u202e' + 'txt.exe').getOrThrow()).toBe('Safe txt.exe');
  });

  it.each([
    ['a short cap', 8, 'abcdefghij', 'abcdefgh'],
    ['controls and format characters', 500, 'a\u001b[2K\rb\u202ec\u2028d', 'a [2K b c d'],
  ])('cleans any text a hook controls for a reader: %s', (_, limit, text, cleaned) => {
    expect(Reason.cleaned(text, limit)).toBe(cleaned);
  });

  it.each(['', '   ', '\n\t\u0007', ' '])('is no reason when it holds nothing but %p', (text) => {
    expect(Reason.parse(text).isNone()).toBe(true);
  });
});
