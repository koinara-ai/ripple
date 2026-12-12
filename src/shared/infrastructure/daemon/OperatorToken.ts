import { timingSafeEqual } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Maybe } from '@/shared/domain/Maybe';

// ADR 0016: a new operator token at every start, kept in memory and in a 0600 file that only the
// daemon's OS user can read. The CLI reads the file; agent tokens never open /operator/.
const randomByteCount = 32;
const fileName = 'operator.token';

export class OperatorToken {
  private constructor(private readonly value: string) {}

  static generate(): OperatorToken {
    const bytes = crypto.getRandomValues(new Uint8Array(randomByteCount));
    return new OperatorToken(`rpo_${bytes.toBase64({ alphabet: 'base64url', omitPadding: true })}`);
  }

  static pathIn(directory: string): string {
    return join(directory, fileName);
  }

  // The file holds the token, then the port the daemon listens on, one line each. An older
  // daemon's file has no port line.
  static parseFile(text: string): { token: string; port: Maybe<number> } {
    const lines = text.split('\n');
    // Stryker disable next-line StringLiteral: split always yields a first line, so the token default is never used; any port default that is not digits reads as no port
    const [token = '', port = ''] = lines;
    return { token, port: /^\d+$/.test(port) ? Maybe.some(Number(port)) : Maybe.none() };
  }

  matches(presented: string): boolean {
    const expected = new TextEncoder().encode(this.value);
    const actual = new TextEncoder().encode(presented);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  // One rename writes the token and its port together, so a reader never pairs one with another.
  async writeTo(directory: string, port: number): Promise<void> {
    const path = OperatorToken.pathIn(directory);
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, `${this.value}\n${port}\n`, { mode: 0o600 });
    await rename(temporary, path);
  }

  async removeFrom(directory: string): Promise<void> {
    await rm(OperatorToken.pathIn(directory), { force: true });
  }

  toPrimitives(): string {
    return this.value;
  }
}
