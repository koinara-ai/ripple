import type { MessageEntry } from '@/shared/infrastructure/cli/DaemonClient';

// A body's lines indented by four spaces, as every command that prints a body shows it, so no line
// of a body can pass for a line the command writes itself. The daemon client gives the body with
// its control and bidi characters escaped already, each line kept.
export const indentedLines = (body: string): string[] =>
  body.split('\n').map((line) => (line === '' ? '' : `    ${line}`));

// One message as `ripple watch` and `ripple inspect conversation` print it (ADR 0029): a header
// line, the body indented, then a blank line. The header always names the conversation, so that
// grep finds every message of one.
export const formatMessageEntry = (message: MessageEntry): string => {
  const header = [
    message.sentAt,
    message.id,
    message.kind,
    `${message.from} -> ${message.to}`,
    `conversation ${message.conversation}`,
  ].join('  ');
  return [header, ...indentedLines(message.body), '', ''].join('\n');
};
