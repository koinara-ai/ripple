import { describe, expect, it } from 'bun:test';
import { agentTokenIn, openMode } from '@/messaging/infrastructure/cli/agentTokenSource';

// A token file is written by another process: the whole input space of its text, as a table.
describe('The agent token in a token file', () => {
  const token = `rpl_${'a'.repeat(21)}-_${'Z9'.repeat(10)}`;

  it.each([
    ['the token and a newline', `${token}\n`],
    ['the token and a carriage return with a newline', `${token}\r\n`],
    ['the token alone', token],
  ])('accepts %s', (_case, text) => {
    const read = agentTokenIn(text, 'The token file /t');

    expect(read).toBe(token);
  });

  it.each([
    ['a second line', `${token}\n${token}\n`],
    ['two newlines', `${token}\n\n`],
    ['a leading newline', `\n${token}`],
    ['a leading space', ` ${token}`],
    ['a trailing space', `${token} \n`],
    ['42 characters after rpl_', `rpl_${'a'.repeat(42)}`],
    ['44 characters after rpl_', `rpl_${'a'.repeat(44)}`],
    ['a plus sign', `rpl_${'a'.repeat(42)}+`],
    ['a slash', `rpl_${'a'.repeat(42)}/`],
    ['the operator token', `rpo_${'a'.repeat(43)}\n7475\n`],
    ['a carriage return alone', `${token}\r`],
    ['nothing', ''],
  ])('refuses %s', (_case, text) => {
    const read = () => agentTokenIn(text, 'The token file /t');

    expect(read).toThrow(
      'The token file /t does not hold an agent token (rpl_ and 43 more characters): nothing was sent.',
    );
  });
});

// Windows has no mode bits; elsewhere any permission for group or others opens the file.
describe('The mode a token file is open to other users with', () => {
  it.each([
    ['linux', 0o100640, '640'],
    ['darwin', 0o100604, '604'],
    ['darwin', 0o100660, '660'],
    ['linux', 0o100601, '601'],
    ['linux', 0o100610, '610'],
  ])('names the mode on %s for %o', (platform, mode, octal) => {
    const open = openMode(mode, platform);

    expect(open.getOrThrow()).toBe(octal);
  });

  it.each([
    ['linux', 0o100600],
    ['darwin', 0o100400],
    ['win32', 0o100666],
  ])('finds nothing open on %s for %o', (platform, mode) => {
    const open = openMode(mode, platform);

    expect(open.isNone()).toBe(true);
  });
});
