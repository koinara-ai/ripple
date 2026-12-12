import type { DaemonAnswer } from '@/shared/infrastructure/cli/DaemonAnswer';

// One message as `ripple watch` and `ripple inspect conversation` print it (ADR 0029): a header
// line, the body indented by four spaces, then a blank line. The header always names the
// conversation, so that grep finds every message of one. Bodies hold no control characters
// (ADR 0018), so they print as they are.
export const formatMessageEntry = (message: DaemonAnswer): string => {
  const header = [
    message.readText('sent_at'),
    message.readText('id'),
    message.readText('kind'),
    `${message.readText('from')} -> ${message.readText('to')}`,
    `conversation ${message.readText('conversation')}`,
  ].join('  ');
  const body = message
    .readText('body')
    .split('\n')
    .map((line) => (line === '' ? '' : `    ${line}`));
  return [header, ...body, '', ''].join('\n');
};
