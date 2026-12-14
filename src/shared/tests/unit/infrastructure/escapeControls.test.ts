import { describe, expect, it } from 'bun:test';
import { escapeControls } from '@/shared/infrastructure/escapeControls';

describe('Escaping controls', () => {
  it('keeps text with only printable characters as it is', () => {
    expect(escapeControls('Registered builder-1: ready.')).toBe('Registered builder-1: ready.');
  });

  it.each([
    ['NUL', '\u0000', '\\u0000'],
    ['a line feed', '\n', '\\u000a'],
    ['a carriage return', '\r', '\\u000d'],
    ['ESC', '\u001b', '\\u001b'],
    ['the last C0 control', '\u001f', '\\u001f'],
    ['DEL', '\u007f', '\\u007f'],
    ['the first C1 control', '\u0080', '\\u0080'],
    ['CSI', '\u009b', '\\u009b'],
    ['the last C1 control', '\u009f', '\\u009f'],
    ['an Arabic letter mark', '\u061c', '\\u061c'],
    ['a left-to-right mark', '\u200e', '\\u200e'],
    ['a right-to-left mark', '\u200f', '\\u200f'],
    ['the first bidi embedding', '\u202a', '\\u202a'],
    ['a right-to-left override', '\u202e', '\\u202e'],
    ['the first bidi isolate', '\u2066', '\\u2066'],
    ['the last bidi isolate', '\u2069', '\\u2069'],
    ['a line separator', '\u2028', '\\u2028'],
    ['a paragraph separator', '\u2029', '\\u2029'],
  ])('writes %s as its escape', (_name, character, escaped) => {
    expect(escapeControls(`a${character}b`)).toBe(`a${escaped}b`);
  });

  it.each([
    ['a space', ' '],
    ['the last printable ASCII character', '~'],
    ['the first character past C1', '\u00a0'],
    ['a zero-width joiner', '\u200d'],
    ['the character before the line separator', '\u2027'],
    ['the character after the overrides', '\u202f'],
    ['the character before the isolates', '\u2065'],
    ['the character after the isolates', '\u206a'],
    ['an emoji joined by a zero-width joiner', '\u{1f469}\u200d\u{1f4bb}'],
  ])('keeps %s', (_name, character) => {
    expect(escapeControls(`a${character}b`)).toBe(`a${character}b`);
  });
});
