import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  readOnceSettled,
  removeDataDirectory,
  runRipple,
  settleDeadlineMs,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { refusalOf, successOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

// Contacts and scoped agents kept by the daemon (ADR 0042), through the CLI and /mcp of a real daemon. Each
// case names its own agents, so the cases share the daemon without seeing each other's contacts.
// Arranging and checking go through the operator API; `ripple` is spawned only for the command a
// case tests. Connection budget per run: about 60 operator requests, 15 `ripple` commands of one
// request each, and 14 MCP clients of a few requests each, well under 300 connections, each held
// in TIME_WAIT for about 30 s (#412).

type Agents = { name: string; waiting: boolean }[];

const agentsOf = async (client: Client) =>
  successOf(await client.callTool({ name: 'agents', arguments: {} })).agents as Agents;

const note = (to: string, body = 'Hi.') => ({
  name: 'send',
  arguments: { to, kind: 'note', body },
});

const openMessages = async (daemon: RunningDaemon, agent: string) =>
  Object((await callOperatorApi(daemon, 'GET', `/operator/agents/${agent}/inbox`)).body).open;

const addAgents = async (daemon: RunningDaemon, ...names: string[]) => {
  const tokens: string[] = [];
  for (const name of names) {
    const { body } = await callOperatorApi(daemon, 'POST', '/operator/agents', { name });
    tokens.push(String(Object(body).token));
  }
  return tokens;
};

const setContacts = (daemon: RunningDaemon, agent: string, contacts: string[]) =>
  callOperatorApi(daemon, 'PUT', `/operator/agents/${agent}/contacts`, { contacts });

const contactsOf = async (daemon: RunningDaemon, agent: string) =>
  Object((await callOperatorApi(daemon, 'GET', `/operator/agents/${agent}/contacts`)).body);

describe('Contacts kept by the daemon', () => {
  let daemon: RunningDaemon;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const add = (...names: string[]) => addAgents(daemon, ...names);
  const set = (agent: string, ...contacts: string[]) => setContacts(daemon, agent, contacts);

  beforeAll(async () => {
    daemon = await startDaemon();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('sets contacts and prints them one per line, as show does, on both sides of each pair', async () => {
    await add('set-lead', 'set-impl', 'set-boss');

    const setOutput = await ripple('agent', 'contacts', 'set', 'set-lead', 'set-impl', 'set-boss');

    expect(setOutput).toEqual({ stdout: 'set-boss\nset-impl\n', stderr: '', exitCode: 0 });
    expect(await ripple('agent', 'contacts', 'show', 'set-lead')).toEqual(setOutput);
    expect((await contactsOf(daemon, 'set-impl')).contacts).toEqual(['set-lead']);
  });

  it('clears an agent, saying so on stderr, and keeps its former contacts scoped', async () => {
    await add('clear-lead', 'clear-impl');
    await set('clear-lead', 'clear-impl');

    const cleared = await ripple('agent', 'contacts', 'clear', 'clear-lead');

    expect(cleared).toEqual({
      stdout: '',
      stderr: 'clear-lead is not scoped: it sees and sends to every agent that is not scoped.\n',
      exitCode: 0,
    });
    expect(await contactsOf(daemon, 'clear-impl')).toEqual({
      name: 'clear-impl',
      scoped: true,
      contacts: [],
    });
  });

  it("refuses an unknown name with the daemon's message and changes nothing", async () => {
    await add('bad-lead', 'bad-impl');
    await set('bad-lead', 'bad-impl');

    const refused = await ripple('agent', 'contacts', 'set', 'bad-lead', 'nobody');

    expect(refused).toEqual({
      stdout: '',
      stderr: 'No agent is named "nobody". ripple agent list shows the agents.\n',
      exitCode: 1,
    });
    expect((await contactsOf(daemon, 'bad-lead')).contacts).toEqual(['bad-impl']);
  });

  it('answers the same set run twice the same, changing nothing the second time', async () => {
    await add('again-lead', 'again-impl');
    const first = await ripple('agent', 'contacts', 'set', 'again-lead', 'again-impl');

    const again = await ripple('agent', 'contacts', 'set', 'again-lead', 'again-impl');

    expect(again).toEqual(first);
    expect((await contactsOf(daemon, 'again-impl')).contacts).toEqual(['again-lead']);
  });

  it('names the usage of the contacts subcommand given, or of all of them for another', async () => {
    const malformed = [
      ['agent', 'contacts'],
      ['agent', 'contacts', 'show'],
      ['agent', 'contacts', 'show', 'a', 'b'],
      ['agent', 'contacts', 'set'],
      ['agent', 'contacts', 'set', 'a'],
      ['agent', 'contacts', 'clear'],
      ['agent', 'contacts', 'clear', 'a', 'b'],
      ['agent', 'contacts', 'bogus'],
    ];

    const results = await Promise.all(malformed.map((args) => runRipple(args)));

    const every = [
      'usage: ripple agent contacts set <agent> <name>...',
      '       ripple agent contacts clear <agent>',
      '       ripple agent contacts show <agent>',
      '',
    ].join('\n');
    expect(results).toEqual(
      [
        every,
        'usage: ripple agent contacts show <agent>\n',
        'usage: ripple agent contacts show <agent>\n',
        'usage: ripple agent contacts set <agent> <name>...\n',
        'usage: ripple agent contacts set <agent> <name>...\n',
        'usage: ripple agent contacts clear <agent>\n',
        'usage: ripple agent contacts clear <agent>\n',
        every,
      ].map((stderr) => ({ stdout: '', stderr, exitCode: 2 })),
    );
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`lists a scoped agent only itself and its contacts, and any other agent only the agents not scoped, in the ${era} protocol era`, async () => {
      const [lead = '', free = ''] = await add(`${era}-lead`, `${era}-free`, `${era}-impl`);
      await set(`${era}-lead`, `${era}-impl`);
      const [leadClient, freeClient] = [
        await connectAgent(daemon, lead, era),
        await connectAgent(daemon, free, era),
      ];

      const [leadNames, freeNames] = [
        (await agentsOf(leadClient)).map((agent) => agent.name),
        (await agentsOf(freeClient)).map((agent) => agent.name),
      ];

      await Promise.all([leadClient.close(), freeClient.close()]);
      expect(leadNames).toEqual([`${era}-impl`, `${era}-lead`]);
      expect(freeNames).toContain(`${era}-free`);
      expect(freeNames).not.toContain(`${era}-lead`);
      expect(freeNames).not.toContain(`${era}-impl`);
    });

    it(`refuses a send out of reach and stores nothing, in the ${era} protocol era`, async () => {
      const [lead = '', free = ''] = await add(
        `${era}-out-lead`,
        `${era}-out-free`,
        `${era}-out-impl`,
      );
      await set(`${era}-out-lead`, `${era}-out-impl`);
      const [leadClient, freeClient] = [
        await connectAgent(daemon, lead, era),
        await connectAgent(daemon, free, era),
      ];

      const refusals = [
        refusalOf(await leadClient.callTool(note(`${era}-out-free`))),
        refusalOf(await freeClient.callTool(note(`${era}-out-impl`))),
      ];

      await Promise.all([leadClient.close(), freeClient.close()]);
      expect(refusals).toEqual([
        {
          code: 'recipient_not_contact',
          message: `You can send only to your contacts (${era}-out-impl): "${era}-out-free" is not one of them.`,
        },
        {
          code: 'recipient_unknown',
          message: `No agent is named "${era}-out-impl". Call agents for the names you can send to.`,
        },
      ]);
      expect(await openMessages(daemon, `${era}-out-free`)).toBe(0);
      expect(await openMessages(daemon, `${era}-out-impl`)).toBe(0);
    });
  }

  it('keeps a former contact scoped when another agent drops its last pair', async () => {
    const [, , dropped = ''] = await add('drop-boss', 'drop-kept', 'drop-lost', 'drop-free');
    await set('drop-boss', 'drop-kept', 'drop-lost');
    await set('drop-boss', 'drop-kept');
    const client = await connectAgent(daemon, dropped, 'modern');

    const [listed, sent] = [await agentsOf(client), await client.callTool(note('drop-free'))];

    await client.close();
    expect(listed.map((agent) => agent.name)).toEqual(['drop-lost']);
    expect(refusalOf(sent)).toEqual({
      code: 'recipient_not_contact',
      message: 'You have no contacts, so you cannot send to "drop-free" or any other agent.',
    });
    expect(await openMessages(daemon, 'drop-free')).toBe(0);
  });

  it('applies a contact change to a session already connected, with no reconnect', async () => {
    const [token = ''] = await add('live-lead', 'live-impl', 'live-free');
    const client = await connectAgent(daemon, token, 'modern');
    const before = await agentsOf(client);
    await set('live-lead', 'live-impl');

    const after = await agentsOf(client);
    const toFree = await client.callTool(note('live-free'));
    const toImpl = await client.callTool(note('live-impl'));

    await client.close();
    expect(before.map((agent) => agent.name)).toContain('live-free');
    expect(after.map((agent) => agent.name)).toEqual(['live-impl', 'live-lead']);
    expect(refusalOf(toFree)).toMatchObject({ code: 'recipient_not_contact' });
    expect(await openMessages(daemon, 'live-free')).toBe(0);
    expect(successOf(toImpl)).toMatchObject({ to: 'live-impl' });
  });

  it("keeps a stranger's send from a waiting agent, and wakes it with its contact's", async () => {
    const [waiterToken = '', contactToken = '', strangerToken = ''] = await add(
      'wait-lead',
      'wait-impl',
      'wait-free',
    );
    await set('wait-lead', 'wait-impl');
    const [waiter, contact, stranger] = [
      await connectAgent(daemon, waiterToken, 'modern'),
      await connectAgent(daemon, contactToken, 'modern'),
      await connectAgent(daemon, strangerToken, 'modern'),
    ];
    const waiting = waiter.callTool({ name: 'wait', arguments: { timeout_seconds: 10 } });
    const waiterIn = (agents: Agents) =>
      agents.some((agent) => agent.name === 'wait-lead' && agent.waiting);
    expect(
      waiterIn(await readOnceSettled(() => agentsOf(contact), waiterIn, settleDeadlineMs)),
    ).toBe(true);

    const refused = await stranger.callTool(note('wait-lead', 'From a stranger.'));
    await contact.callTool(note('wait-lead', 'From the contact.'));

    const news = successOf(await waiting);
    await Promise.all([waiter.close(), contact.close(), stranger.close()]);
    expect(refusalOf(refused)).toMatchObject({ code: 'recipient_unknown' });
    expect(
      (news.messages as { from: string; body: string }[]).map(({ from, body }) => [from, body]),
    ).toEqual([['wait-impl', 'From the contact.']]);
  });

  it('still lists every agent for the operator', async () => {
    await add('op-lead', 'op-impl', 'op-free');
    await set('op-lead', 'op-impl');

    const listed = await ripple('agent', 'list');

    expect(listed.stdout).toContain('op-lead');
    expect(listed.stdout).toContain('op-impl');
    expect(listed.stdout).toContain('op-free');
  });
});

describe('Contacts across a daemon restart', () => {
  it('keeps the pairs and the scoped state of every agent', async () => {
    const first = await startDaemon();
    const [, , lostToken = ''] = await addAgents(first, 'boss', 'kept', 'lost', 'free');
    await setContacts(first, 'boss', ['kept', 'lost']);
    await setContacts(first, 'boss', ['kept']);
    await first.stop();

    const restarted = await startDaemon(first.dataDirectory);

    const [contacts, listed] = await (async () => {
      try {
        const read = await Promise.all(
          ['boss', 'kept', 'lost', 'free'].map((agent) => contactsOf(restarted, agent)),
        );
        const client = await connectAgent(restarted, lostToken, 'modern');
        const agents = await agentsOf(client);
        await client.close();
        return [read, agents] as const;
      } finally {
        await restarted.stop();
        await removeDataDirectory(first.dataDirectory);
      }
    })();
    expect(contacts).toEqual([
      { name: 'boss', scoped: true, contacts: ['kept'] },
      { name: 'kept', scoped: true, contacts: ['boss'] },
      { name: 'lost', scoped: true, contacts: [] },
      { name: 'free', scoped: false, contacts: [] },
    ]);
    expect(listed.map((agent) => agent.name)).toEqual(['lost']);
  });
});
