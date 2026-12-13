import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { download } from '../go-public-audit';

// A stand-in for api.github.com and its storage host, on loopback.
let server: ReturnType<typeof Bun.serve>;
let address: string;
let directory: string;
const tries = new Map<string, number>();
let storageAuthorization: string | null = 'unset';

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'download-'));
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      tries.set(pathname, (tries.get(pathname) ?? 0) + 1);
      if (pathname === '/storage/zip') {
        storageAuthorization = request.headers.get('authorization');
        return new Response('zip bytes');
      }
      if (pathname === '/ok') {
        return Response.redirect(`${address}/storage/zip`, 302);
      }
      if (pathname === '/gone') {
        return new Response('{}', { status: 410 });
      }
      if (pathname === '/limited') {
        return (tries.get(pathname) ?? 0) < 3
          ? new Response('{}', { status: 403, headers: { 'retry-after': '0' } })
          : new Response('direct zip');
      }
      if (pathname === '/down') {
        return new Response('{}', { status: 503, headers: { 'retry-after': '0' } });
      }
      return new Response('{}', { status: 401 });
    },
  });
  address = `http://127.0.0.1:${server.port}`;
});

afterAll(async () => {
  await server.stop(true);
  await rm(directory, { recursive: true });
});

describe('download', () => {
  it('follows the redirect to the storage without the token', async () => {
    const file = join(directory, 'ok.zip');

    expect(await download('ok', file, 'secret', address)).toBe(true);

    expect(await readFile(file, 'utf8')).toBe('zip bytes');
    expect(storageAuthorization).toBeNull();
  });

  it('counts a 410 as gone', async () => {
    expect(await download('gone', join(directory, 'gone.zip'), 'secret', address)).toBe(false);
  });

  it('tries again after a rate limit that asks for a pause', async () => {
    const file = join(directory, 'limited.zip');

    expect(await download('limited', file, 'secret', address)).toBe(true);

    expect(await readFile(file, 'utf8')).toBe('direct zip');
    expect(tries.get('/limited')).toBe(3);
  });

  it('stops on a server that never recovers, naming the path and not the token', async () => {
    const failing = download('down', join(directory, 'down.zip'), 'secret', address);

    await expect(failing).rejects.toThrow('GET down failed after 5 tries: HTTP 503');
  });

  it('stops at once on a refusal', async () => {
    const failing = download('refused', join(directory, 'refused.zip'), 'secret', address);

    await expect(failing).rejects.toThrow('GET refused failed: HTTP 401');
    expect(tries.get('/refused')).toBe(1);
  });

  it('tries again after a dropped connection, then stops', async () => {
    const closed = await Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
    const dead = `http://127.0.0.1:${closed.port}`;
    await closed.stop(true);

    const pauses: number[] = [];
    const failing = download('x', join(directory, 'x.zip'), 'secret', dead, async (seconds) => {
      pauses.push(seconds);
    });

    await expect(failing).rejects.toThrow('GET x failed after 5 tries');
    expect(pauses).toEqual([2, 4, 8, 16]);
  });
});
