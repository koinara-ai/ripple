import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { chmod, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { version } from '../../../../package.json' with { type: 'json' };
import {
  createDataDirectory,
  logOnceItShows,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from './daemonProcess';

const operatorTokenPath = (directory: string) => join(directory, 'operator.token');

const operatorUrl = (daemon: RunningDaemon, path: string) => daemon.mcpUrl.replace('/mcp', path);

describe('The daemon', () => {
  let daemon: RunningDaemon;
  let agentToken: string;
  let operatorToken: string;

  beforeAll(async () => {
    daemon = await startDaemon();
    agentToken = (
      await runRipple(['agent', 'add', 'builder-1'], operatorEnvironment(daemon))
    ).stdout.trim();
    operatorToken = (await readFile(operatorTokenPath(daemon.dataDirectory), 'utf8')).trim();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('announces its version, MCP URL and data directory on stderr once it is ready', () => {
    const log = daemon.log();

    expect(log).toContain(
      `ripple ${version} serving ${daemon.mcpUrl} with data in ${daemon.dataDirectory}`,
    );
  });

  it('keeps the operator token and the store in files only its user can read', async () => {
    const files = ['operator.token', 'ripple.db', 'ripple.db-wal'].map((name) =>
      join(daemon.dataDirectory, name),
    );

    const modes = await Promise.all(files.map(async (path) => (await stat(path)).mode & 0o777));

    expect(modes).toEqual([0o600, 0o600, 0o600]);
    expect(operatorToken).toMatch(/^rpo_[A-Za-z0-9_-]{43}$/);
  });

  it('refuses a host that is not loopback and any request with an origin, and logs each refusal', async () => {
    const [foreignHost, withOrigin] = await Promise.all([
      fetch(daemon.mcpUrl, { method: 'POST', headers: { host: 'evil.example.com' } }),
      fetch(daemon.mcpUrl, { method: 'POST', headers: { origin: 'http://127.0.0.1:3000' } }),
    ]);

    expect([foreignHost.status, withOrigin.status]).toEqual([403, 403]);
    expect(await logOnceItShows(daemon, 'ripple: refused 403 /mcp untrusted_caller')).toContain(
      'ripple: refused 403 /mcp untrusted_caller',
    );
  });

  it('answers 404 with no body on any path other than /mcp and /operator/', async () => {
    const response = await fetch(operatorUrl(daemon, '/.well-known/oauth-protected-resource'));

    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });

  it('refuses /mcp without a token, with a wrong one and with the operator token, never logging a token', async () => {
    const calls = [undefined, `rpl_${'A'.repeat(43)}`, operatorToken].map((token) =>
      fetch(daemon.mcpUrl, {
        method: 'POST',
        headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
        body: '{}',
      }),
    );

    const responses = await Promise.all(calls);

    const bodies = await Promise.all(responses.map((response) => response.json()));
    expect(responses.map((response) => response.status)).toEqual([401, 401, 401]);
    expect(bodies).toMatchObject([
      { error: { data: { code: 'token_missing' } } },
      { error: { data: { code: 'token_invalid' } } },
      { error: { data: { code: 'token_invalid' } } },
    ]);
    expect(daemon.log()).not.toContain(operatorToken);
  });

  it('refuses /operator/ with an agent token, before any version is stamped', async () => {
    const response = await fetch(operatorUrl(daemon, '/operator/agents'), {
      headers: { authorization: `Bearer ${agentToken}`, 'ripple-version': version },
    });

    expect(response.status).toBe(401);
    expect(response.headers.get('ripple-version')).toBeNull();
    expect(await response.json()).toEqual({
      error: { code: 'token_invalid', message: 'Ripple refused this operator token.' },
    });
  });

  it('refuses an operator request from another version, stamps its own and changes nothing', async () => {
    const response = await fetch(operatorUrl(daemon, '/operator/agents'), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${operatorToken}`,
        'ripple-version': '9.9.9',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'intruder' }),
    });

    expect(response.status).toBe(409);
    expect(response.headers.get('ripple-version')).toBe(version);
    expect(await response.json()).toMatchObject({
      error: { code: 'version_mismatch', daemon: version, client: '9.9.9' },
    });
    const again = await runRipple(['agent', 'add', 'intruder'], operatorEnvironment(daemon));
    expect(again.exitCode).toBe(0);
  });

  it('refuses an operator request without a version as a version mismatch', async () => {
    const response = await fetch(operatorUrl(daemon, '/operator/agents'), {
      method: 'POST',
      headers: { authorization: `Bearer ${operatorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'versionless' }),
    });

    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body).toMatchObject({ error: { code: 'version_mismatch', daemon: version } });
    expect(body).not.toHaveProperty('error.client');
  });

  it('answers an operator route it does not have with route_unknown', async () => {
    const response = await fetch(operatorUrl(daemon, '/operator/teleport'), {
      method: 'POST',
      headers: { authorization: `Bearer ${operatorToken}`, 'ripple-version': version },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: {
        code: 'route_unknown',
        message: 'The Ripple daemon has no route POST /operator/teleport.',
      },
    });
  });

  it('refuses a second daemon on the same data directory with exit 1, leaving the first one running', async () => {
    const second = await runRipple(['serve', '--port', '0', '--data-dir', daemon.dataDirectory]);

    expect(second.exitCode).toBe(1);
    expect(second.stderr).toContain(
      'database is locked. Another ripple serve is using this data directory.',
    );
    expect((await readFile(operatorTokenPath(daemon.dataDirectory), 'utf8')).trim()).toBe(
      operatorToken,
    );
  });

  it('refuses to listen on a port that is already taken, with exit 1 and no operator token', async () => {
    const directory = await createDataDirectory();

    const second = await runRipple([
      'serve',
      '--port',
      String(daemon.port),
      '--data-dir',
      directory,
    ]);

    expect(second.exitCode).toBe(1);
    expect(second.stderr).toContain(`Cannot listen on 127.0.0.1:${daemon.port}`);
    expect(await Bun.file(operatorTokenPath(directory)).exists()).toBe(false);
    await removeDataDirectory(directory);
  });
});

describe('Starting and stopping the daemon', () => {
  it('refuses a data directory that other users can open, with exit 1 and no operator token', async () => {
    const directory = await createDataDirectory();
    await chmod(directory, 0o755);

    const serve = await runRipple(['serve', '--port', '0', '--data-dir', directory]);

    expect(serve.exitCode).toBe(1);
    expect(serve.stderr).toContain(
      `The data directory ${directory} is open to other users (mode 755).`,
    );
    expect(await Bun.file(operatorTokenPath(directory)).exists()).toBe(false);
    await removeDataDirectory(directory);
  });

  it('exits 0 on SIGTERM and deletes the operator token, keeping the agents', async () => {
    const directory = await createDataDirectory();
    const first = await startDaemon(directory);
    await runRipple(['agent', 'add', 'kept'], operatorEnvironment(first));

    const exitCode = await first.stop();

    expect(exitCode).toBe(0);
    expect(await Bun.file(operatorTokenPath(directory)).exists()).toBe(false);
    const second = await startDaemon(directory);
    const again = await runRipple(['agent', 'add', 'kept'], operatorEnvironment(second));
    expect(again.stderr).toContain('The name "kept" is taken.');
    await second.stop();
    await removeDataDirectory(directory);
  });
});

describe('An operator command without a daemon', () => {
  it('exits 3 and says to start the daemon when no daemon runs on the data directory', async () => {
    const directory = await createDataDirectory();

    const added = await runRipple(['agent', 'add', 'builder-1'], { RIPPLE_DATA_DIR: directory });

    expect(added.exitCode).toBe(3);
    expect(added.stderr).toBe(
      `No Ripple daemon is running on ${directory}. Start it with ripple serve, or set RIPPLE_DATA_DIR to its data directory.\n`,
    );
    await removeDataDirectory(directory);
  });

  it('exits 3 when the daemon left a token behind but nothing answers at the port', async () => {
    const directory = await createDataDirectory();
    await Bun.write(operatorTokenPath(directory), `rpo_${'A'.repeat(43)}\n`);

    const added = await runRipple(['agent', 'add', 'builder-1'], {
      RIPPLE_DATA_DIR: directory,
      RIPPLE_PORT: '1',
    });

    expect(added.exitCode).toBe(3);
    expect(added.stderr).toBe(
      'Cannot reach the Ripple daemon at http://127.0.0.1:1. Start it with ripple serve.\n',
    );
    await removeDataDirectory(directory);
  });
});
