// Two paths name one file when they differ only in case or in how a character is composed: Apple's
// file systems, the default on macOS, open both spellings of `A.json` and `a.json`, and of an
// accent typed composed or decomposed (a path copied from Finder is decomposed), as one file. A
// file declared twice holds one `ripple` entry. Paths are compared this way on every platform.
const normalizeForComparison = (path: string): string => path.normalize('NFC').toLowerCase();

export const isSameFile = (first: string, second: string): boolean =>
  normalizeForComparison(first) === normalizeForComparison(second);
