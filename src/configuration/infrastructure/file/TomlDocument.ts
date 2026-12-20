import { type AST, getStaticTOMLValue, ParseError, parseTOML } from 'toml-eslint-parser';
import { Maybe } from '@/shared/domain/Maybe';

// A TOML 1.0 document with the line of every table, key and array element, so that an error
// found in its value can name the line it comes from (ADR 0024).

type Path = (string | number)[];

type KeyLines = Map<string, number>;

export type TomlError = { line: number; message: string };

export type TomlReading =
  | { kind: 'document'; document: TomlDocument }
  | { kind: 'syntaxError'; line: number; message: string }
  | { kind: 'forbiddenKeys'; errors: TomlError[] };

// The parser and the value it builds recurse once per level of nesting, so a file nested deep
// enough overflows the stack: the text is measured first. No ripple.toml needs more than 2.
const maximumDepth = 100;

// Strings and comments, whose brackets are text: multi-line strings first, so that their quotes
// are not read as the end of a one-line string.
const textPattern =
  /"""(?:\\[\s\S]|[^\\])*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'[^'\n]*'|#[^\n]*/g;

// Each string and comment is replaced by its line breaks, so every line keeps its number.
const withoutText = (source: string): string =>
  // Stryker disable next-line StringLiteral: the filler of each character holds no bracket, so only the line breaks count
  source.replaceAll(textPattern, (text) => text.replaceAll(/[^\n]/g, ''));

const nesting: Record<string, number> = { '[': 1, '{': 1, ']': -1, '}': -1 };

type Scan = { readonly depth: number; readonly deepest: Maybe<number> };

const scanCharacter =
  (line: number) =>
  (scan: Scan, character: string): Scan => {
    if (scan.deepest.isSome()) {
      return scan;
    }
    const depth = scan.depth + (nesting[character] ?? 0);
    return { depth, deepest: depth > maximumDepth ? Maybe.some(line) : Maybe.none() };
  };

// The line on which the nesting first passes the limit, carrying the depth from line to line.
const tooDeepAt = (source: string): Maybe<number> =>
  withoutText(source)
    .split('\n')
    .reduce<Scan>((scan, line, index) => [...line].reduce(scanCharacter(index + 1), scan), {
      depth: 0,
      deepest: Maybe.none(),
    }).deepest;

// Keys that would reach the prototype of every object once the value is built, or be read
// through it: refused before the value exists.
const forbiddenKeys = ['__proto__', 'constructor', 'prototype'];

// Every key of the document, in its order. The nesting limit keeps this recursion shallow.
const keysIn = (node: AST.TOMLNode): AST.TOMLKey[] => {
  switch (node.type) {
    case 'Program':
    case 'TOMLTopLevelTable':
    case 'TOMLInlineTable':
      return node.body.flatMap(keysIn);
    case 'TOMLTable':
      return [node.key, ...node.body.flatMap(keysIn)];
    case 'TOMLKeyValue':
      return [node.key, ...keysIn(node.value)];
    case 'TOMLArray':
      return node.elements.flatMap(keysIn);
    default:
      return [];
  }
};

const forbiddenKeysOf = (program: AST.TOMLProgram): TomlError[] =>
  keysIn(program).flatMap((key) =>
    keyNames(key)
      .filter((name) => forbiddenKeys.includes(name))
      .map((name) => ({ line: key.loc.start.line, message: `The key ${name} is not allowed.` })),
  );

const keyOf = (path: Path) => JSON.stringify(path);

type KeyLine = [key: string, line: number];

const keyNames = (key: AST.TOMLKey): string[] =>
  key.keys.map((part) => (part.type === 'TOMLBare' ? part.name : part.value));

// Every path to a key of a dotted key, `a.b.c`, sits on the key's own line.
const prefixLines = (prefix: Path, names: string[], line: number): KeyLine[] =>
  names.map((_, index) => [keyOf([...prefix, ...names.slice(0, index + 1)]), line]);

const valueLines = (path: Path, node: AST.TOMLContentNode): KeyLine[] => {
  if (node.type === 'TOMLInlineTable') {
    return node.body.flatMap((keyValue) => keyValueLines(path, keyValue));
  }
  if (node.type === 'TOMLArray') {
    return node.elements.flatMap((element, index): KeyLine[] => [
      [keyOf([...path, index]), element.loc.start.line],
      ...valueLines([...path, index], element),
    ]);
  }
  return [];
};

const keyValueLines = (prefix: Path, keyValue: AST.TOMLKeyValue): KeyLine[] => {
  const names = keyNames(keyValue.key);
  return [
    ...prefixLines(prefix, names, keyValue.loc.start.line),
    ...valueLines([...prefix, ...names], keyValue.value),
  ];
};

const topLevelLines = (node: AST.TOMLKeyValue | AST.TOMLTable): KeyLine[] => {
  if (node.type === 'TOMLKeyValue') {
    return keyValueLines([], node);
  }
  const header: KeyLine[] = node.resolvedKey.map((_, index) => [
    keyOf(node.resolvedKey.slice(0, index + 1)),
    node.loc.start.line,
  ]);
  return [...header, ...node.body.flatMap((keyValue) => keyValueLines(node.resolvedKey, keyValue))];
};

// The line of every table, key and array element, by its path in the parsed value: an
// [[agent]] table's path ends in its index, as the value's does. A path that appears twice, as
// `agent` does in every [[agent]] header, keeps its first line.
const keyLinesOf = (program: AST.TOMLProgram): KeyLines =>
  new Map(
    program.body
      .flatMap((table) => table.body)
      .flatMap(topLevelLines)
      .toReversed(),
  );

export class TomlDocument {
  private constructor(
    private readonly program: AST.TOMLProgram,
    private readonly lines: KeyLines,
  ) {}

  static read(source: string): TomlReading {
    return tooDeepAt(source).fold<TomlReading>(
      () => TomlDocument.parse(source),
      (line) => ({
        kind: 'syntaxError',
        line,
        message: `Arrays and inline tables nest at most ${maximumDepth} deep.`,
      }),
    );
  }

  private static parse(source: string): TomlReading {
    try {
      const program = parseTOML(source, { tomlVersion: '1.0' });
      const forbidden = forbiddenKeysOf(program);
      if (forbidden.length > 0) {
        return { kind: 'forbiddenKeys', errors: forbidden };
      }
      return { kind: 'document', document: new TomlDocument(program, keyLinesOf(program)) };
    } catch (error) {
      if (error instanceof ParseError) {
        // The parser's messages are sentences without their full stop.
        return { kind: 'syntaxError', line: error.lineNumber, message: `${error.message}.` };
      }
      throw error;
    }
  }

  value(): unknown {
    return getStaticTOMLValue(this.program);
  }

  // A missing key has no line of its own: it gets the line of the deepest table on its path,
  // and a key missing at the top gets line 1.
  lineOf(path: Path): number {
    return (
      path
        .map((_, index) => this.lines.get(keyOf(path.slice(0, path.length - index))))
        .find((line) => line !== undefined) ?? 1
    );
  }
}
