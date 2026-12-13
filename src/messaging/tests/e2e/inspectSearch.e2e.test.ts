import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';

setDefaultTimeout(e2eTimeoutMs);

type Receipt = { id: string; sent_at: string };

describe('The operator searching messages', () => {
  let daemon: RunningDaemon;
  let coordinator: Client;
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const send = async (to: string, kind: string, body: string): Promise<Receipt> => {
    const result = await coordinator.callTool({ name: 'send', arguments: { to, kind, body } });
    const { id, sent_at } = Object(result.structuredContent);
    return { id, sent_at };
  };

  beforeAll(async () => {
    daemon = await startDaemon();
    const token = (await ripple('agent', 'add', 'coordinator')).stdout.trim();
    for (const name of [
      'builder-1',
      'printed',
      'narrowed',
      'quiet',
      'busy',
      'leaving',
      'dashed',
      'repeated',
    ]) {
      await ripple('agent', 'add', name);
    }
    coordinator = await connectAgent(daemon, token, 'modern');
  });

  afterAll(async () => {
    await coordinator.close();
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('answers the search route with the agent and its matching messages, as the search tool does', async () => {
    const match = await send('builder-1', 'note', 'Build the parser.');
    await send('builder-1', 'note', 'Review the lexer.');

    const answer = await callOperatorApi(
      daemon,
      'GET',
      '/operator/agents/builder-1/search?text=PARSER',
    );

    expect(answer).toEqual({
      status: 200,
      body: {
        agent: 'builder-1',
        messages: [
          {
            id: match.id,
            kind: 'note',
            from: 'coordinator',
            to: 'builder-1',
            conversation: match.id,
            sent_at: match.sent_at,
            state: 'unread',
          },
        ],
      },
    });
  });

  it('refuses an unknown agent with 404 and a bad or empty criterion or cursor with 400 naming it', async () => {
    const paths = [
      '/operator/agents/nobody/search?text=parser',
      '/operator/agents/builder-1/search?kind=task',
      '/operator/agents/builder-1/search?text=',
      '/operator/agents/builder-1/search?text=parser&cursor=page-2',
    ];

    const answers = await Promise.all(paths.map((path) => callOperatorApi(daemon, 'GET', path)));

    expect(answers).toEqual([
      {
        status: 404,
        body: {
          error: {
            code: 'agent_unknown',
            message: 'No agent is named "nobody". ripple agent list shows the agents.',
          },
        },
      },
      {
        status: 400,
        body: { error: expect.objectContaining({ code: 'invalid_argument', argument: 'kind' }) },
      },
      {
        status: 400,
        body: { error: expect.objectContaining({ code: 'invalid_argument', argument: 'text' }) },
      },
      {
        status: 400,
        body: { error: expect.objectContaining({ code: 'invalid_argument', argument: 'cursor' }) },
      },
    ]);
  });

  it('ignores a query parameter that is no criterion, so a search with only that has none', async () => {
    const answer = await callOperatorApi(
      daemon,
      'GET',
      '/operator/agents/builder-1/search?query=parser',
    );

    expect(answer).toEqual({
      status: 400,
      body: {
        error: {
          code: 'invalid_argument',
          message: 'Give text, from or kind: search needs at least one.',
          argument: 'text',
        },
      },
    });
  });

  it('prints the matching messages newest first under a header, with each question state', async () => {
    const note = await send('printed', 'note', 'Build the parser.');
    await send('printed', 'note', 'Review the lexer.');
    const question = await send('printed', 'question', 'Which parser?');

    const inspected = await ripple('inspect', 'search', 'printed', '--text', 'parser');

    expect(inspected).toEqual({
      stdout: [
        `ID                        SENT AT                   FROM         TO       KIND      STATE   CONVERSATION              QUESTION`,
        `${question.id}  ${question.sent_at}  coordinator  printed  question  unread  ${question.id}  pending`,
        `${note.id}  ${note.sent_at}  coordinator  printed  note      unread  ${note.id}`,
        '',
      ].join('\n'),
      stderr: '',
      exitCode: 0,
    });
  });

  it('narrows the matches by sender and by kind', async () => {
    await send('narrowed', 'note', 'Build the parser.');
    const question = await send('narrowed', 'question', 'Which parser?');
    const done = await send('narrowed', 'result', 'The parser is merged.');
    const idsPrinted = async (...options: string[]) =>
      (await ripple('inspect', 'search', 'narrowed', ...options)).stdout
        .trimEnd()
        .split('\n')
        .slice(1)
        .map((line) => line.split(' ')[0]);

    const [byKind, bySenderAndKind] = [
      await idsPrinted('--kind', 'question'),
      await idsPrinted('--from', 'coordinator', '--kind', 'result', '--text', 'merged'),
    ];

    expect(byKind).toEqual([question.id]);
    expect(bySenderAndKind).toEqual([done.id]);
  });

  it('lists the matches of a removed agent, whose messages removal keeps', async () => {
    const kept = await send('leaving', 'note', 'Build the parser.');
    const removed = await ripple('agent', 'remove', 'leaving');

    const inspected = await ripple('inspect', 'search', 'leaving', '--text', 'parser');

    expect(removed.exitCode).toBe(0);
    expect(inspected.exitCode).toBe(0);
    expect(inspected.stdout.split('\n')[1]?.startsWith(kept.id)).toBe(true);
  });

  it('takes a dash-led text written as --text=-1', async () => {
    const match = await send('dashed', 'note', 'Fix the -1 regression.');
    await send('dashed', 'note', 'Fix the parser.');

    const inspected = await ripple('inspect', 'search', 'dashed', '--text=-1');

    expect(inspected.exitCode).toBe(0);
    expect(
      inspected.stdout
        .trimEnd()
        .split('\n')
        .slice(1)
        .map((line) => line.split(' ')[0]),
    ).toEqual([match.id]);
  });

  it('takes the first value of a repeated query parameter', async () => {
    const parser = await send('repeated', 'note', 'Build the parser.');
    await send('repeated', 'note', 'Build the lexer.');

    const answer = await callOperatorApi(
      daemon,
      'GET',
      '/operator/agents/repeated/search?text=parser&text=lexer',
    );

    expect(answer).toMatchObject({ status: 200, body: { messages: [{ id: parser.id }] } });
    expect(Object(answer.body).messages).toHaveLength(1);
  });

  it('says when nothing matches, printing nothing on stdout', async () => {
    await send('quiet', 'note', 'Build the parser.');

    const inspected = await ripple('inspect', 'search', 'quiet', '--text', 'lexer');

    expect(inspected).toEqual({ stdout: '', stderr: 'No messages of quiet match.\n', exitCode: 0 });
  });

  it('refuses an unknown agent or a bad criterion with the daemon message, with exit 1', async () => {
    const [unknown, badKind, noCriterion] = [
      await ripple('inspect', 'search', 'nobody', '--text', 'parser'),
      await ripple('inspect', 'search', 'quiet', '--kind', 'task'),
      await ripple('inspect', 'search', 'quiet'),
    ];

    expect(unknown).toEqual({
      stdout: '',
      stderr: 'No agent is named "nobody". ripple agent list shows the agents.\n',
      exitCode: 1,
    });
    expect(badKind).toEqual({
      stdout: '',
      stderr: 'kind must be note, question, answer or result.\n',
      exitCode: 1,
    });
    expect(noCriterion).toEqual({
      stdout: '',
      stderr: 'Give text, from or kind: search needs at least one.\n',
      exitCode: 1,
    });
  });

  it('finds nothing from a sender no agent has, and refuses a name no agent can have', async () => {
    const inspected = await ripple('inspect', 'search', 'quiet', '--from', 'ghost');
    const malformed = await ripple('inspect', 'search', 'quiet', '--from', 'Ghost');

    expect(inspected).toEqual({ stdout: '', stderr: 'No messages of quiet match.\n', exitCode: 0 });
    expect(malformed).toEqual({
      stdout: '',
      stderr: 'No agent is named "Ghost".\n',
      exitCode: 1,
    });
  });

  it('follows next_cursor to the last page, newest first', async () => {
    // Two senders, so neither pair passes loop-guard's 60 messages (ADR 0025).
    const second = await connectAgent(
      daemon,
      (await ripple('agent', 'add', 'second-sender')).stdout.trim(),
      'modern',
    );
    const sent: Receipt[] = [];
    for (let count = 0; count < 101; count += 1) {
      const body = `Step ${count} of the parser & lexer.`;
      if (count % 2 === 0) {
        sent.push(await send('busy', 'note', body));
      } else {
        const result = await second.callTool({
          name: 'send',
          arguments: { to: 'busy', kind: 'note', body },
        });
        const { id, sent_at } = Object(result.structuredContent);
        sent.push({ id, sent_at });
      }
    }
    await second.close();

    const inspected = await ripple('inspect', 'search', 'busy', '--text', 'lexer & PARSER');

    const ids = inspected.stdout
      .trimEnd()
      .split('\n')
      .slice(1)
      .map((line) => line.split(' ')[0]);
    expect(ids).toEqual(sent.map((receipt) => receipt.id).toReversed());
  });
});
