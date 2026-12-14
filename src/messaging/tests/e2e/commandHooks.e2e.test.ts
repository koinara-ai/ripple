import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  e2eTimeoutMs,
  logOnceItShows,
  operatorEnvironment,
  type RunningDaemon,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { refusalOf, successOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

// Built at run time, so no scanner sees a whole secret-looking value in the source.
const canary = ['pin', 'canary', '7311'].join('-');

const program = async (path: string, text: string) => {
  await writeFile(path, text);
  await chmod(path, 0o755);
};

// Every ripple process this file starts runs from the test's own temp folder: a HOME, a data
// directory and a working directory inside it, and a port of its own (0 for a daemon, 1 for a CLI
// that must reach none), so nothing it does reaches the operator's setup or the repository.
const isolation = async (folder: string) => {
  const home = join(folder, 'home');
  const data = join(folder, 'data');
  const cwd = join(folder, 'cwd');
  await Promise.all([home, cwd].map((each) => mkdir(each, { recursive: true })));
  const environment = { HOME: home, RIPPLE_DATA_DIR: data, RIPPLE_PORT: '1' };
  return {
    data,
    ripple: (args: string[], extra: Record<string, string> = {}) =>
      runRipple(args, { ...environment, ...extra }, cwd),
    serve: (configuration: string) =>
      startDaemon(data, { args: ['--config', configuration], environment: { HOME: home }, cwd }),
  };
};

type Isolation = Awaited<ReturnType<typeof isolation>>;

// Every file under a folder, its bytes as text, to search for a value.
const everyFileIn = async (folder: string): Promise<string[]> => {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true });
  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) =>
        (await readFile(join(entry.parentPath, entry.name))).toString('latin1'),
      ),
  );
};

// The fixture hooks, each writing only to absolute paths inside the test's folder.
const writeHooks = async (folder: string) => {
  const bun = process.execPath;
  await program(
    join(folder, 'redact.ts'),
    [
      `#!${bun}`,
      'const text = await Bun.stdin.text();',
      // Its own input on stderr, which a send hook's log must keep to its size.
      'console.error(text);',
      'const input = JSON.parse(text);',
      `const body = input.message.body.replaceAll(${JSON.stringify(canary)}, '[redacted]');`,
      "console.log(JSON.stringify({ decision: 'allow', body }));",
      '',
    ].join('\n'),
  );
  await program(
    join(folder, 'mark.ts'),
    `#!${bun}\nawait Bun.stdin.text();\nconsole.log(JSON.stringify({ decision: 'allow', trust: 'untrusted' }));\n`,
  );
  await program(
    join(folder, 'record.sh'),
    `#!/bin/sh\npwd > '${folder}/pwd'\nprintf '%s\\n' "$#" "$@" > '${folder}/argv'\ncat > '${folder}/stdin'\nexit 0\n`,
  );
  await program(join(folder, 'deny.sh'), "#!/bin/sh\necho 'No secrets in a note.' >&2\nexit 2\n");
  await program(join(folder, 'broken.sh'), '#!/bin/sh\nexit 1\n');
  const configuration = join(folder, 'ripple.toml');
  await writeFile(
    configuration,
    [
      'version = 1',
      ...[
        ['redact', 'send', 'redacted', './redact.ts'],
        ['record', 'send', 'recorded', './record.sh'],
        ['deny', 'send', 'denied', './deny.sh'],
        ['broken', 'send', 'broken', './broken.sh'],
        ['mark', 'deliver', 'marked', './mark.ts'],
      ].flatMap(([name, on, to, run]) => [
        '[[hook]]',
        `name = "${name}"`,
        `on = "${on}"`,
        `to = "${to}"`,
        `run = ["${run}"]`,
      ]),
    ].join('\n'),
  );
  return configuration;
};

const addAgents = async (daemon: RunningDaemon, names: string[]) => {
  const tokens = new Map<string, string>();
  for (const name of names) {
    const added = await callOperatorApi(daemon, 'POST', '/operator/agents', { name });
    tokens.set(name, String((added.body as { token: unknown }).token));
  }
  return tokens;
};

const send = (from: Client, to: string, body: string, extra: object = {}) =>
  from.callTool({ name: 'send', arguments: { to, kind: 'note', body, ...extra } });

// A real daemon served with a ripple.toml of real command hooks, each filtered to its own
// recipient, set up through the operator API (5 requests). Connections per run: 6 MCP clients
// (2 + 1 + 1 + 2, one per agent per case) and 1 CLI process (hook list).
describe('Command hooks declared in ripple.toml', () => {
  let folder = '';
  let daemon: RunningDaemon | undefined;
  let isolated: Isolation;
  let tokens = new Map<string, string>();
  const connect = (name: string, era: 'modern' | 'legacy' = 'modern') =>
    connectAgent(daemon as RunningDaemon, tokens.get(name) ?? '', era);

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-command-hooks-'));
    isolated = await isolation(folder);
    daemon = await isolated.serve(await writeHooks(folder));
    tokens = await addAgents(daemon, ['lead', 'recorded', 'denied', 'broken', 'marked']);
  });

  afterAll(async () => {
    try {
      await daemon?.stop();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('names its command hooks before it serves, and lists what each runs', async () => {
    const running = daemon as RunningDaemon;

    const listed = await isolated.ripple(['hook', 'list'], operatorEnvironment(running));

    expect(running.log()).toContain('Send hooks: redact, record, deny, broken.');
    expect(running.log()).toContain('Deliver hooks: loop-guard, mark.');
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toContain(`run ${join(folder, 'redact.ts')} (5000 ms, closed)`);
  });

  it('lets a client command find the daemon through a ripple.toml whose hook names no program', async () => {
    const running = daemon as RunningDaemon;
    const client = join(folder, 'client.toml');
    await writeFile(
      client,
      [
        'version = 1',
        '[daemon]',
        `port = ${running.port}`,
        `data_dir = "${running.dataDirectory}"`,
        '[[hook]]',
        'name = "scan"',
        'on = "send"',
        'run = ["./missing.sh"]',
      ].join('\n'),
    );

    const held = await isolated.ripple(['hold', 'list', '--config', client], {
      RIPPLE_DATA_DIR: '',
      RIPPLE_PORT: '',
    });

    expect(held).toMatchObject({ exitCode: 0, stderr: 'No messages are held.\n' });
  });

  it('gives the recipient the trust mark a deliver hook set, and the sender no trust mark', async () => {
    const [lead, reader] = [await connect('lead'), await connect('marked')];

    const sent = successOf(await send(lead, 'marked', 'Build the parser.'));
    const delivered = successOf(
      await reader.callTool({ name: 'read', arguments: { ids: [sent.id] } }),
    );
    const own = successOf(await lead.callTool({ name: 'read', arguments: { ids: [sent.id] } }));

    await Promise.all([lead.close(), reader.close()]);
    expect(delivered.messages).toEqual([expect.objectContaining({ trust: 'untrusted' })]);
    expect(own.messages).toEqual([expect.not.objectContaining({ trust: expect.anything() })]);
  });

  // The evidence is the argv and stdin the hook recorded; the absent file only adds to it.
  it('hands a hostile body to the hook as data on stdin, in the folder that holds the file', async () => {
    const lead = await connect('lead');
    const pwned = join(folder, 'pwned');
    const body = `$(touch ${pwned}) \`touch ${pwned}\`; touch ${pwned}`;

    successOf(await send(lead, 'recorded', body));

    await lead.close();
    expect((await readFile(join(folder, 'pwd'), 'utf8')).trim()).toBe(await realpath(folder));
    expect(await readFile(join(folder, 'argv'), 'utf8')).toBe('0\n');
    expect(JSON.parse(await readFile(join(folder, 'stdin'), 'utf8')).message.body).toBe(body);
    expect(await Bun.file(pwned).exists()).toBe(false);
  });

  it('refuses a send its hook refuses by exit 2, with the reason it gave', async () => {
    const lead = await connect('lead');

    const refused = refusalOf(await send(lead, 'denied', 'Ready.'));

    await lead.close();
    expect(refused).toMatchObject({
      code: 'message_refused',
      hook: 'deny',
      reason: 'No secrets in a note. ',
      to: 'denied',
    });
  });

  it.each(['modern', 'legacy'] as const)(
    'refuses a send whose hook failed closed with hook_failed, in the %s protocol era',
    async (era) => {
      const lead = await connect('lead', era);

      const refused = refusalOf(await send(lead, 'broken', 'Ready.'));

      await lead.close();
      expect(refused).toEqual({
        code: 'hook_failed',
        message:
          'The hook broken could not check this message, so no message was stored. Send it again once, and tell your operator if it fails again.',
        hook: 'broken',
      });
    },
  );
});

// A daemon of its own, stopped by the test, so the store is searched while it runs and after.
// Connections: 2 MCP clients and 2 operator API requests.
describe('A send hook that redacts', () => {
  it('keeps the canary out of every file of the data directory and of the log, and answers a faithful retry with the first receipt', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ripple-redaction-'));
    let daemon: RunningDaemon | undefined;
    try {
      const isolated = await isolation(folder);
      daemon = await isolated.serve(await writeHooks(folder));
      const tokens = await addAgents(daemon, ['lead', 'redacted']);
      const lead = await connectAgent(daemon, tokens.get('lead') ?? '', 'modern');
      const reader = await connectAgent(daemon, tokens.get('redacted') ?? '', 'modern');
      const body = `Call me with the PIN ${canary}.`;
      // Holds no canary, so it is stored as sent, and the same search must find it.
      const control = ['control', 'text', '4410'].join('-');
      successOf(await send(lead, 'redacted', control));

      const first = successOf(await send(lead, 'redacted', body, { idempotency_key: 'pin-1' }));
      const retry = successOf(await send(lead, 'redacted', body, { idempotency_key: 'pin-1' }));
      const read = successOf(
        await reader.callTool({ name: 'read', arguments: { ids: [first.id] } }),
      );
      await Promise.all([lead.close(), reader.close()]);
      // The hook echoed its input, canary included, on stderr: the log keeps its size only.
      const log = await logOnceItShows(daemon, 'hook redact wrote ');
      const whileRunning = await everyFileIn(isolated.data);
      await daemon.stop();
      // Everything the daemon printed, up to its exit.
      const finalLog = daemon.log();
      daemon = undefined;
      const afterStop = await everyFileIn(isolated.data);

      expect(read.messages).toEqual([
        expect.objectContaining({ body: 'Call me with the PIN [redacted].' }),
      ]);
      expect(retry).toMatchObject({ id: first.id, replay: true });
      expect(log).toMatch(/hook redact wrote \d+ bytes to stderr/);
      for (const printed of [log, finalLog]) {
        expect(printed).not.toContain(canary);
      }
      for (const files of [whileRunning, afterStop]) {
        expect(files.some((bytes) => bytes.includes(control))).toBe(true);
        expect(files.some((bytes) => bytes.includes(canary))).toBe(false);
      }
    } finally {
      await daemon?.stop();
      await rm(folder, { recursive: true, force: true });
    }
  });
});

// Connections: 5 CLI processes, none of which reaches a daemon.
describe('A ripple.toml whose hook runs no program', () => {
  let folder = '';
  let isolated: Isolation;
  let configuration = '';

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-missing-hook-'));
    isolated = await isolation(folder);
    configuration = join(folder, 'ripple.toml');
    await writeFile(
      configuration,
      'version = 1\n[[hook]]\nname = "scan"\non = "send"\nrun = ["./missing.sh"]\n',
    );
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('is refused by config check, apply and serve with the same line, serve before it serves', async () => {
    const refusal = `${configuration}:5: hook[0].run names ${join(folder, 'missing.sh')}, which does not exist.\n`;

    const checked = await isolated.ripple(['config', 'check', '--config', configuration]);
    const applied = await isolated.ripple(['apply', '--config', configuration]);
    const served = await isolated.ripple(['serve', '--config', configuration, '--port', '0']);

    for (const { exitCode, stderr } of [checked, applied, served]) {
      expect(exitCode).toBe(1);
      expect(stderr).toContain(refusal);
    }
    expect(served.stderr).not.toContain('serving');
  });

  it('takes a bare command on the PATH the reading process was given, and no other', async () => {
    const bin = join(folder, 'bin');
    await mkdir(bin, { recursive: true });
    await program(join(bin, 'ripple-scan'), '#!/bin/sh\nexit 0\n');
    const bare = join(folder, 'bare.toml');
    await writeFile(
      bare,
      'version = 1\n[[hook]]\nname = "scan"\non = "send"\nrun = ["ripple-scan"]\n',
    );

    const found = await isolated.ripple(['config', 'check', '--config', bare], {
      PATH: `${bin}:/usr/bin:/bin`,
    });
    const missing = await isolated.ripple(['config', 'check', '--config', bare], {
      PATH: '/usr/bin:/bin',
    });

    expect(found).toMatchObject({ exitCode: 0, stdout: `${bare} is valid.\n` });
    expect(missing).toMatchObject({
      exitCode: 1,
      stderr: `${bare}:5: hook[0].run names ripple-scan, which is not on PATH.\n`,
    });
  });
});

// One daemon per stop signal, each in a folder of its own, with one send hook that records its
// process group and sleeps.
describe('A daemon told to stop while a command hook runs', () => {
  const groupIsAlive = (group: number) => {
    try {
      process.kill(-group, 0);
      return true;
    } catch {
      return false;
    }
  };

  it.each(['SIGINT', 'SIGTERM'] as const)(
    'ends the hook process group on %s, and exits 0',
    async (signal) => {
      const folder = await mkdtemp(join(tmpdir(), 'ripple-hook-stop-'));
      try {
        const isolated = await isolation(folder);
        const groupFile = join(folder, 'group');
        await program(
          join(folder, 'slow.sh'),
          `#!/bin/sh\necho $$ > '${groupFile}.tmp'\nmv '${groupFile}.tmp' '${groupFile}'\nsleep 30\n`,
        );
        const configuration = join(folder, 'ripple.toml');
        await writeFile(
          configuration,
          'version = 1\n[[hook]]\nname = "slow"\non = "send"\nrun = ["./slow.sh"]\ntimeout_ms = 30000\n',
        );
        const daemon = await isolated.serve(configuration);
        const tokens = await addAgents(daemon, ['lead', 'reader']);
        const lead = await connectAgent(daemon, tokens.get('lead') ?? '', 'modern');
        const sending = send(lead, 'reader', 'Held by the hook.').catch(() => undefined);
        while (!(await Bun.file(groupFile).exists())) {
          await Bun.sleep(20);
        }
        const group = Number((await readFile(groupFile, 'utf8')).trim());
        const aliveBefore = groupIsAlive(group);

        const exitCode = await daemon.stop(signal);
        await sending;

        expect(aliveBefore).toBe(true);
        expect(exitCode).toBe(0);
        expect(groupIsAlive(group)).toBe(false);
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  );
});
