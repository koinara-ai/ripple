import { escapeControls } from '@/shared/infrastructure/escapeControls';

// The daemon's one writer of its log, stderr (ADR 0015). Whatever an agent, a hook or a peer put in
// a line reaches the log with its controls escaped and on one line, so each line it writes stays
// one line of the daemon's own and drives no terminal. Each line is cut at a limit long enough for
// a message and a stack of about fifteen frames, and short enough that a peer answering a megabyte
// adds no more.
export const logLineLimit = 2000;

// An error as its stack, its own fields (such as `code`) and its cause, each cause once: a cause
// seen before ends the chain. Any other value as Bun prints it.
const textOf = (part: unknown, seen: ReadonlySet<Error> = new Set()): string => {
  if (typeof part === 'string') {
    return part;
  }
  if (!(part instanceof Error)) {
    return Bun.inspect(part);
  }
  if (seen.has(part)) {
    return '(seen above)';
  }
  const stack = part.stack ?? `${part.name}: ${part.message}`;
  const { cause, ...fields } = { ...part, cause: part.cause };
  const ownFields = Object.keys(fields).length === 0 ? '' : ` ${Bun.inspect(fields)}`;
  const causeText = cause === undefined ? '' : ` cause: ${textOf(cause, new Set([...seen, part]))}`;
  return `${stack}${ownFields}${causeText}`;
};

const cut = (line: string): string => {
  if (line.length <= logLineLimit) {
    return line;
  }
  const kept = line.slice(0, logLineLimit);
  return `${kept.isWellFormed() ? kept : kept.slice(0, -1)} [cut]`;
};

// A writer of log lines into a sink: stderr for the daemon, a list for a test.
export const writeLogLine =
  (sink: (line: string) => void) =>
  (...parts: unknown[]): void => {
    sink(cut(escapeControls(parts.map((part) => textOf(part)).join(' '))));
  };

export const logLine = writeLogLine((line) => console.error(line));
