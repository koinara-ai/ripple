import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  readOnceSettled,
  runRipple,
  settleDeadlineMs,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { refusalOf, successOf, timestampFormat } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

// Built at run time, so no scanner sees a whole secret-looking value in the source.
const canary = ['audit', 'canary', '5521'].join('-');

const auditPoints = ['sent', 'held', 'released', 'refused', 'read', 'acknowledged'];

// One audit hook per point, each appending its input to a file of its own, a send hook that
// refuses the messages to `denied`, a deliver hook that holds those to `held`, and an audit hook
// on sent that always fails.
const writeConfiguration = async (folder: string) => {
  const append = join(folder, 'append.sh');
  await writeFile(append, `#!/bin/sh\ncat >> "$1.jsonl"\necho >> "$1.jsonl"\n`);
  await chmod(append, 0o755);
  const failing = join(folder, 'failing.sh');
  await writeFile(failing, '#!/bin/sh\nexit 1\n');
  await chmod(failing, 0o755);
  const configuration = join(folder, 'ripple.toml');
  await writeFile(
    configuration,
    [
      'version = 1',
      '[[hook]]',
      'name = "deny"',
      'on = "send"',
      'to = "denied"',
      'decide = "refuse"',
      'reason = "Not to this agent."',
      '[[hook]]',
      'name = "review"',
      'on = "deliver"',
      'to = "held"',
      'decide = "hold"',
      'reason = "Check it first."',
      ...auditPoints.flatMap((point) => [
        '[[hook]]',
        `name = "audit-${point}"`,
        `on = "${point}"`,
        `run = ["./append.sh", "${point}"]`,
      ]),
      '[[hook]]',
      'name = "fails"',
      'on = "sent"',
      'run = ["./failing.sh"]',
    ].join('\n'),
  );
  return configuration;
};

type AuditEvent = Record<string, unknown>;

// The events an audit hook wrote, each line one input of its own.
const inputsOf = async (folder: string, point: string): Promise<AuditEvent[]> => {
  const text = await readFile(join(folder, `${point}.jsonl`), 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as AuditEvent);
};

// The hook's events of one message, or of any when no id is given, once its file holds at least
// one, within the settle deadline: a hook writes after the call that published its event answered.
const eventsOf = (folder: string, point: string, id: unknown): Promise<AuditEvent[]> =>
  readOnceSettled(
    async () =>
      (await inputsOf(folder, point)).filter(
        (input) => id === undefined || (input.message as AuditEvent).id === id,
      ),
    (events) => events.length > 0,
    settleDeadlineMs,
  );

// The one event a hook wrote for the message, failing on none or more than one.
const onlyEventOf = async (folder: string, point: string, id?: unknown): Promise<AuditEvent> => {
  const events = await eventsOf(folder, point, id);
  expect(events).toHaveLength(1);
  return events[0] as AuditEvent;
};

const occurrencesIn = (text: string, line: string) => text.split(line).length - 1;

const send = (from: Client, to: string, body = 'Build the parser.') =>
  from.callTool({ name: 'send', arguments: { to, kind: 'note', body } });

// One real daemon served with the audit hooks above. Requests per run: 4 operator API requests,
// 2 MCP clients of about 4 requests each plus 7 tool calls, 2 CLI processes (hold release, hook
// list): under 30.
describe('Audit hooks declared in ripple.toml', () => {
  let folder = '';
  let daemon: RunningDaemon | undefined;
  let lead: Client | undefined;
  let builder: Client | undefined;
  const ripple = (args: string[]) =>
    runRipple(
      args,
      { HOME: join(folder, 'home'), ...operatorEnvironment(daemon as RunningDaemon) },
      folder,
    );

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-audit-hooks-'));
    await mkdir(join(folder, 'home'));
    daemon = await startDaemon(join(folder, 'data'), {
      args: ['--config', await writeConfiguration(folder)],
      environment: { HOME: join(folder, 'home') },
      cwd: folder,
    });
    const tokens = new Map<string, string>();
    for (const name of ['lead', 'builder', 'held', 'denied']) {
      const added = await callOperatorApi(daemon, 'POST', '/operator/agents', { name });
      tokens.set(name, String((added.body as { token: unknown }).token));
    }
    lead = await connectAgent(daemon, tokens.get('lead') ?? '', 'modern');
    builder = await connectAgent(daemon, tokens.get('builder') ?? '', 'modern');
  });

  afterAll(async () => {
    try {
      await Promise.all([lead?.close(), builder?.close()]);
      await daemon?.stop();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('names its audit hooks after the deliver line, before it serves', () => {
    const log = (daemon as RunningDaemon).log();

    const deliverLine = log.indexOf('Deliver hooks: loop-guard, review.');
    const auditLine = log.indexOf(
      'Audit hooks: audit-sent, audit-held, audit-released, audit-refused, audit-read, audit-acknowledged, fails.',
    );
    const servingLine = log.search(/ripple \S+ serving /);

    expect(deliverLine).toBeGreaterThanOrEqual(0);
    expect(auditLine).toBeGreaterThan(deliverLine);
    expect(servingLine).toBeGreaterThan(auditLine);
  });

  it('gives a message sent, read and acknowledged one event at each point, never its body', async () => {
    const sent = successOf(await send(lead as Client, 'builder', `The PIN is ${canary}.`));
    successOf(await (builder as Client).callTool({ name: 'read', arguments: { ids: [sent.id] } }));
    successOf(
      await (builder as Client).callTool({ name: 'acknowledge', arguments: { ids: [sent.id] } }),
    );

    const inputs = [
      await onlyEventOf(folder, 'sent', sent.id),
      await onlyEventOf(folder, 'read', sent.id),
      await onlyEventOf(folder, 'acknowledged', sent.id),
    ];

    expect(inputs.map(({ on, hook }) => [on, hook])).toEqual([
      ['sent', 'audit-sent'],
      ['read', 'audit-read'],
      ['acknowledged', 'audit-acknowledged'],
    ]);
    expect(inputs.map(({ message }) => message)).toEqual(
      ['unread', 'read', 'acknowledged'].map((state) => ({
        id: sent.id,
        kind: 'note',
        from: 'lead',
        to: 'builder',
        conversation: sent.id,
        sent_at: expect.stringMatching(timestampFormat),
        state,
      })),
    );
    const version = (daemon as RunningDaemon).log().match(/ripple (\S+) serving /)?.[1];
    expect(inputs.map(({ ripple: written }) => written)).toEqual([version, version, version]);
    const files = await Promise.all(
      auditPoints.map((point) => readFile(join(folder, `${point}.jsonl`), 'utf8').catch(() => '')),
    );
    expect(files.some((text) => text.includes(canary))).toBe(false);
    expect((daemon as RunningDaemon).log()).not.toContain(canary);
  });

  it('logs the failure of the hook that exits 1, and stores and delivers the message as without it', async () => {
    const sent = successOf(await send(lead as Client, 'builder', 'Another one.'));

    const log = await logOnceItShows(
      daemon as RunningDaemon,
      `hook fails failed on the sent event of ${String(sent.id)}: exited with status 1`,
    );
    const read = successOf(
      await (builder as Client).callTool({ name: 'read', arguments: { ids: [sent.id] } }),
    );

    expect(log).toContain(`hook fails failed on the sent event of ${String(sent.id)}`);
    expect(read.messages).toEqual([expect.objectContaining({ id: sent.id, body: 'Another one.' })]);
  });

  it('gives a held message sent, state held, then held, then released, and logs the hold once', async () => {
    const sent = successOf(await send(lead as Client, 'held'));

    const released = await ripple(['hold', 'release', String(sent.id)]);
    const inputs = [
      await onlyEventOf(folder, 'sent', sent.id),
      await onlyEventOf(folder, 'held', sent.id),
      await onlyEventOf(folder, 'released', sent.id),
    ];

    expect(released.exitCode).toBe(0);
    expect(inputs.map(({ message }) => (message as AuditEvent).state)).toEqual([
      'held',
      'held',
      'unread',
    ]);
    expect(inputs[1]?.message).toMatchObject({ hook: 'review', reason: 'Check it first.' });
    const holdLine = `hook review held ${String(sent.id)} from lead to held: Check it first.`;
    expect(occurrencesIn((daemon as RunningDaemon).log(), holdLine)).toBe(1);
  });

  it('refuses a send as before, gives one refused event and logs the refusal once', async () => {
    const refused = refusalOf(await send(lead as Client, 'denied'));

    await logOnceItShows(daemon as RunningDaemon, 'hook deny refused msg_');
    const event = await onlyEventOf(folder, 'refused');

    expect(refused).toMatchObject({ code: 'message_refused', hook: 'deny' });
    const message = event.message as AuditEvent;
    expect(message).toEqual({
      id: expect.stringMatching(/^msg_/),
      kind: 'note',
      from: 'lead',
      to: 'denied',
      conversation: message.id,
      hook: 'deny',
      reason: 'Not to this agent.',
    });
    const refusalLine = `hook deny refused ${String(message.id)} from lead to denied: Not to this agent.`;
    expect(occurrencesIn((daemon as RunningDaemon).log(), refusalLine)).toBe(1);
  });

  it('lists the audit hooks with ripple hook list', async () => {
    const listed = await ripple(['hook', 'list']);

    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toMatch(
      /^audit-read +read +\* +\* +\* +run \S*\/append\.sh read \(5000 ms\) +no +no *$/m,
    );
    expect(listed.stdout).toMatch(
      /^fails +sent +\* +\* +\* +run \S*\/failing\.sh \(5000 ms\) +no +no *$/m,
    );
  });
});

// A daemon of its own, stopped by the test while its one audit hook runs and two events wait.
// Requests: 2 operator API requests, 1 MCP client of about 4 requests and 3 tool calls.
describe("An audit hook's queue at the daemon's stop", () => {
  it('drops the waiting events with one line, and starts no run', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'ripple-audit-stop-'));
    let daemon: RunningDaemon | undefined;
    try {
      await mkdir(join(folder, 'home'));
      const slow = join(folder, 'slow.sh');
      // It marks its start, then sleeps in short steps, so the stop's SIGKILL ends it.
      await writeFile(
        slow,
        `#!/bin/sh\necho started >> '${folder}/started'\ni=0; while [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done\n`,
      );
      await chmod(slow, 0o755);
      const configuration = join(folder, 'ripple.toml');
      await writeFile(
        configuration,
        ['version = 1', '[[hook]]', 'name = "slow"', 'on = "sent"', 'run = ["./slow.sh"]'].join(
          '\n',
        ),
      );
      daemon = await startDaemon(join(folder, 'data'), {
        args: ['--config', configuration],
        environment: { HOME: join(folder, 'home') },
        cwd: folder,
      });
      const tokens = new Map<string, string>();
      for (const name of ['lead', 'builder']) {
        const added = await callOperatorApi(daemon, 'POST', '/operator/agents', { name });
        tokens.set(name, String((added.body as { token: unknown }).token));
      }
      const lead = await connectAgent(daemon, tokens.get('lead') ?? '', 'modern');
      for (const body of ['One.', 'Two.', 'Three.']) {
        successOf(await send(lead, 'builder', body));
      }
      await lead.close();
      await readOnceSettled(
        () => readFile(join(folder, 'started'), 'utf8').catch(() => ''),
        (text) => text !== '',
        settleDeadlineMs,
      );

      await daemon.stop();
      const log = daemon.log();
      daemon = undefined;

      expect(occurrencesIn(log, 'hook slow dropped 2 waiting events: the daemon is stopping')).toBe(
        1,
      );
      expect(log).not.toContain('did not start');
      expect(await readFile(join(folder, 'started'), 'utf8')).toBe('started\n');
    } finally {
      await daemon?.stop();
      await rm(folder, { recursive: true, force: true });
    }
  });
});
