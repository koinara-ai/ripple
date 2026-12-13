import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import {
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';

// The contacts routes are a wire boundary: the CLI is another process. Each case runs on the real
// request handler over its socketless fetch, so no request opens a connection (#412).

let daemon: InProcessDaemon;
let operatorToken: string;
let agentToken: string;

const contactsPath = (name: string) =>
  `http://127.0.0.1:${daemon.port}/operator/agents/${encodeURIComponent(name)}/contacts`;

const call = async (
  method: 'GET' | 'PUT',
  name: string,
  { body, token = operatorToken }: { body?: string | undefined; token?: string } = {},
) => {
  const response = await daemon.fetch(contactsPath(name), {
    method,
    headers: {
      ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
      'ripple-version': version,
      'content-type': 'application/json',
    },
    ...(body === undefined ? {} : { body }),
  });
  return { status: response.status, body: Object(await response.json()) };
};

const put = (name: string, value: unknown) => call('PUT', name, { body: JSON.stringify(value) });

const contactsOf = async (name: string) => (await call('GET', name)).body.contacts;

const refusal = (status: number, code: string, message: string, details = {}) => ({
  status,
  body: { error: { code, message, ...details } },
});

const unknownAgent = (name: string) =>
  refusal(404, 'agent_unknown', `No agent is named "${name}". ripple agent list shows the agents.`);

describe('The operator contacts routes', () => {
  beforeEach(async () => {
    daemon = await startInProcessDaemon();
    operatorToken = OperatorToken.parseFile(
      await readFile(join(daemon.dataDirectory, 'operator.token'), 'utf8'),
    ).token;
    for (const name of ['coordinator', 'impl-7', 'retired']) {
      await daemon.addAgent(name);
    }
    agentToken = await daemon.addAgent('lead-7');
    await daemon.fetch(`http://127.0.0.1:${daemon.port}/operator/agents/retired/remove`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operatorToken}`, 'ripple-version': version },
    });
    await put('lead-7', { contacts: ['coordinator'] });
  });

  afterEach(async () => {
    await daemon.stop();
  });

  it('replaces the contacts, mutually, keeping a dropped contact scoped, and answers them', async () => {
    const answer = await put('lead-7', { contacts: ['impl-7'] });

    expect(answer).toEqual({
      status: 200,
      body: { name: 'lead-7', scoped: true, contacts: ['impl-7'] },
    });
    expect(await contactsOf('impl-7')).toEqual(['lead-7']);
    expect((await call('GET', 'coordinator')).body).toEqual({
      name: 'coordinator',
      scoped: true,
      contacts: [],
    });
  });

  it('drops every pair of the agent given an empty list, so it is no longer scoped', async () => {
    const answer = await put('lead-7', { contacts: [] });

    expect(answer).toEqual({ status: 200, body: { name: 'lead-7', scoped: false, contacts: [] } });
    expect(await contactsOf('coordinator')).toEqual([]);
  });

  it('answers the same body twice the same, changing nothing the second time', async () => {
    const first = await put('lead-7', { contacts: ['impl-7', 'coordinator'] });

    const second = await put('lead-7', { contacts: ['impl-7', 'coordinator'] });

    expect(second).toEqual(first);
    expect(second.body.contacts).toEqual(['coordinator', 'impl-7']);
  });

  it('accepts a removed agent as a contact, and ignores an extra key as the other routes do', async () => {
    const answer = await put('lead-7', { contacts: ['retired'], note: 'ignored' });

    expect(answer).toEqual({
      status: 200,
      body: { name: 'lead-7', scoped: true, contacts: ['retired'] },
    });
  });

  it('refuses an agent no one has, well formed or not', async () => {
    const names = ['nobody', 'Not-A-Name', 'bad%zz'];

    const answers = await Promise.all(names.map((name) => put(name, { contacts: ['impl-7'] })));

    expect(answers).toEqual(names.map(unknownAgent));
    expect(await contactsOf('impl-7')).toEqual([]);
  });

  it('refuses a contact no agent has, naming it, and changes nothing', async () => {
    const contacts = ['nobody', 'Not-A-Name'];

    const answers = await Promise.all(
      contacts.map((contact) => put('lead-7', { contacts: ['impl-7', contact] })),
    );

    expect(answers).toEqual(contacts.map(unknownAgent));
    expect(await contactsOf('lead-7')).toEqual(['coordinator']);
    expect(await contactsOf('impl-7')).toEqual([]);
  });

  it('refuses the agent among its own contacts, and a name given twice, changing nothing', async () => {
    const bodies = [{ contacts: ['impl-7', 'lead-7'] }, { contacts: ['impl-7', 'impl-7'] }];

    const answers = await Promise.all(bodies.map((body) => put('lead-7', body)));

    expect(answers).toEqual([
      refusal(
        400,
        'invalid_argument',
        'contacts names lead-7 itself: an agent is always within its own reach.',
        { argument: 'contacts' },
      ),
      refusal(400, 'invalid_argument', 'contacts names impl-7 twice.', { argument: 'contacts' }),
    ]);
    expect(await contactsOf('lead-7')).toEqual(['coordinator']);
  });

  it('refuses a body that is not a JSON object, changing nothing', async () => {
    const bodies = [undefined, 'not json', '["impl-7"]', 'null'];

    const answers = await Promise.all(bodies.map((body) => call('PUT', 'lead-7', { body })));

    expect(answers).toEqual(
      bodies.map(() =>
        refusal(400, 'invalid_argument', 'The request body must be a JSON object.', {
          argument: 'body',
        }),
      ),
    );
    expect(await contactsOf('lead-7')).toEqual(['coordinator']);
  });

  it('refuses contacts that are missing or not a list of names, naming contacts', async () => {
    const bodies = [{}, { contacts: 'impl-7' }, { contacts: ['impl-7', 7] }];

    const answers = await Promise.all(bodies.map((body) => put('lead-7', body)));

    expect(answers).toEqual(
      bodies.map(() =>
        refusal(400, 'invalid_argument', 'contacts must be a list of agent names.', {
          argument: 'contacts',
        }),
      ),
    );
    expect(await contactsOf('lead-7')).toEqual(['coordinator']);
  });

  it('refuses a request without the operator token, as every operator route does', async () => {
    const tokens = ['', 'rpo_not-the-token', agentToken];

    const answers = await Promise.all(
      tokens.flatMap((token) => [
        call('PUT', 'lead-7', { body: '{"contacts":[]}', token }),
        call('GET', 'lead-7', { token }),
      ]),
    );

    expect(answers.map(({ status, body }) => [status, body.error.code])).toEqual([
      [401, 'token_missing'],
      [401, 'token_missing'],
      [401, 'token_invalid'],
      [401, 'token_invalid'],
      [401, 'token_invalid'],
      [401, 'token_invalid'],
    ]);
    expect(await contactsOf('lead-7')).toEqual(['coordinator']);
  });

  it('shows the contacts of an agent with and without them, and refuses an agent no one has', async () => {
    const answers = await Promise.all(
      ['lead-7', 'impl-7', 'nobody'].map((name) => call('GET', name)),
    );

    expect(answers).toEqual([
      { status: 200, body: { name: 'lead-7', scoped: true, contacts: ['coordinator'] } },
      { status: 200, body: { name: 'impl-7', scoped: false, contacts: [] } },
      unknownAgent('nobody'),
    ]);
  });
});
