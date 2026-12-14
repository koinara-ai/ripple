import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkOwnSocket } from '@/wake/infrastructure/checkOwnSocket';

describe('The check of a socket an agent names', () => {
  let folder: string;
  let socket: string;
  let listener: { stop: (closeActive?: boolean) => void };
  const me = process.getuid?.() ?? -1;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-own-socket-'));
    socket = join(folder, 'own.sock');
    listener = Bun.listen({ unix: socket, socket: { data: () => undefined } });
  });

  afterEach(async () => {
    listener.stop(true);
    await rm(folder, { recursive: true, force: true });
  });

  it('accepts a socket the user owns', async () => {
    expect(await checkOwnSocket(socket, me)).toBeUndefined();
  });

  it.each([
    ['a relative path', () => 'own.sock', 'it is not an absolute path'],
    ['a missing path', () => join(folder, 'missing.sock'), 'nothing is there'],
  ])('refuses %s', async (_case, pathOf, reason) => {
    const path = pathOf();

    await expect(checkOwnSocket(path, me)).rejects.toThrow(`refused ${path}: ${reason}`);
  });

  it('refuses a regular file and a link to the socket', async () => {
    const file = join(folder, 'file');
    const link = join(folder, 'link.sock');
    await writeFile(file, '');
    await symlink(socket, link);

    const causes = await Promise.all(
      [file, link].map((path) => checkOwnSocket(path, me).catch((error: Error) => error.message)),
    );

    expect(causes).toEqual([
      `refused ${file}: it is not a socket`,
      `refused ${link}: it is not a socket`,
    ]);
  });

  it('refuses a socket another user owns', async () => {
    await expect(checkOwnSocket(socket, me + 1)).rejects.toThrow(
      `refused ${socket}: it is not owned by user ${me + 1}`,
    );
  });
});
