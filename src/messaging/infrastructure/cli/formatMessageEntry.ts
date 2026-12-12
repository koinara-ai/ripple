import type { MessageEntry } from '@/shared/infrastructure/cli/DaemonClient';

// One message as `ripple watch` and `ripple inspect conversation` print it (ADR 0029): a header
// line, the body indented by four spaces, then a blank line. The header always names the
// conversation, so that grep finds every message of one. Bodies hold no control characters
// (ADR 0018), so they print as they are.
export const formatMessageEntry = (message: MessageEntry): string => {
  const header = [
    message.sentAt,
    message.id,
    message.kind,
    `${message.from} -> ${message.to}`,
    `conversation ${message.conversation}`,
  ].join('  ');
  const body = message.body.split('\n').map((line) => (line === '' ? '' : `    ${line}`));
  return [header, ...body, '', ''].join('\n');
};
