import { describe, expect, it } from 'bun:test';
import { Maybe } from '@/shared/domain/Maybe';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';

describe('The operator token file', () => {
  const token = `rpo_${'A'.repeat(43)}`;

  it.each([
    ['the token, then the port', `${token}\n7475\n`, Maybe.some(7475)],
    ['the token alone, as an older daemon writes it', `${token}\n`, Maybe.none<number>()],
    ['the token without a line end', token, Maybe.none<number>()],
    ['a second line that is not digits', `${token}\nabc\n`, Maybe.none<number>()],
    ['an empty second line', `${token}\n\n`, Maybe.none<number>()],
    ['digits followed by more', `${token}\n12a\n`, Maybe.none<number>()],
    ['a negative number', `${token}\n-1\n`, Maybe.none<number>()],
    ['a port line that ends in a carriage return', `${token}\n7475\r\n`, Maybe.none<number>()],
    ['a port line without a final line end', `${token}\n7475`, Maybe.some(7475)],
  ])('reads the token, and a port only from a line of digits, from %s', (_case, text, port) => {
    const read = OperatorToken.parseFile(text);

    expect(read).toEqual({ token, port });
  });

  it('reads an empty token and no port from an empty file', () => {
    const read = OperatorToken.parseFile('');

    expect(read).toEqual({ token: '', port: Maybe.none<number>() });
  });
});
