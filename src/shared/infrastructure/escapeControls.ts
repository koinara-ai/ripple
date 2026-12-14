// Text another process chose, made safe to print on a terminal or a log line: each character that
// can drive a terminal, break the line or reorder what follows it is written as its \u escape. The
// set is C0, DEL, C1, the bidi marks (the Arabic letter mark included), embeddings, overrides and
// isolates, and the line and paragraph separators. Other format characters, such as the
// zero-width joiner, stay: emoji and scripts need them, and they move no cursor and reorder
// nothing.
const escaped = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/gu;

export const escapeControls = (text: string): string =>
  text.replace(
    escaped,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
