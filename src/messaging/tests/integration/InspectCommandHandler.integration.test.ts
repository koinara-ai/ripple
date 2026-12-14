import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { InspectCommandHandler } from '@/messaging/infrastructure/cli/InspectCommandHandler';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';

type Receipt = { id: string; sent_at: string };

// The commands against the daemon's real request handler, served in this process. The daemon is
// shared by the whole file, so each test owns the agents and words it inspects; the coordinator
// asks and the builder answers.
describe('The inspect commands', () => {
  let daemon: InProcessDaemon;
  let coordinator: Client;
  let builder: Client;
  const client = () => new DaemonClient(daemon.dataDirectory, daemon.port, version);
  const commands = () => new InspectCommandHandler(client());
  const call = async (from: Client, name: string, args: Record<string, unknown>) => {
    const result = await from.callTool({ name, arguments: args });
    return Object(result.structuredContent) as Receipt;
  };
  const answeredQuestion = async (body: string, key: string) => {
    const question = await call(coordinator, 'send', {
      to: 'builder',
      kind: 'question',
      body,
      idempotency_key: key,
    });
    await call(builder, 'read', { ids: [question.id] });
    const answer = await call(builder, 'reply', {
      message: question.id,
      kind: 'answer',
      body: 'The fast one.',
    });
    return { question, answer };
  };

  beforeAll(async () => {
    daemon = await startInProcessDaemon();
    coordinator = await connectInProcess(daemon, await daemon.addAgent('coordinator'));
    builder = await connectInProcess(daemon, await daemon.addAgent('builder'));
  });

  afterAll(async () => {
    await coordinator.close();
    await builder.close();
    await daemon.stop();
  });

  it('say an inbox has no open messages', async () => {
    await daemon.addAgent('quiet');

    const output = await commands().inspectInbox('quiet');

    expect(output).toEqual({ stdout: '', stderr: 'quiet has no open messages.\n' });
  });

  it('show the open messages of an inbox, each question with its state', async () => {
    await daemon.addAgent('inboxed');
    const note = await call(coordinator, 'send', { to: 'inboxed', kind: 'note', body: 'Hi.' });
    const pending = await call(coordinator, 'send', {
      to: 'inboxed',
      kind: 'question',
      body: 'Which?',
    });
    const withdrawn = await call(coordinator, 'send', {
      to: 'inboxed',
      kind: 'question',
      body: 'Still needed?',
    });
    await call(coordinator, 'withdraw', { question: withdrawn.id });

    const output = await commands().inspectInbox('inboxed');

    expect(output).toEqual({
      stdout: [
        'ID                        SENT AT                   FROM         KIND      STATE   CONVERSATION              QUESTION',
        `${note.id}  ${note.sent_at}  coordinator  note      unread  ${note.id}`,
        `${pending.id}  ${pending.sent_at}  coordinator  question  unread  ${pending.id}  pending`,
        `${withdrawn.id}  ${withdrawn.sent_at}  coordinator  question  unread  ${withdrawn.id}  abandoned`,
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('search with the criteria they are given, an answered question with its answer', async () => {
    const { question, answer } = await answeredQuestion('Which searchable parser?', 'ask-search');

    const output = await commands().inspectSearch('coordinator', [
      ['text', 'searchable'],
      ['kind', 'question'],
    ]);

    expect(output).toEqual({
      stdout: [
        'ID                        SENT AT                   FROM         TO       KIND      STATE         CONVERSATION              QUESTION',
        `${question.id}  ${question.sent_at}  coordinator  builder  question  acknowledged  ${question.id}  answered by ${answer.id}`,
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('say no message matches a search', async () => {
    const output = await commands().inspectSearch('coordinator', [['text', 'nowhere']]);

    expect(output).toEqual({ stdout: '', stderr: 'No messages of coordinator match.\n' });
  });

  it('show a question with its answer, when it was read and acknowledged, and its key', async () => {
    const { question, answer } = await answeredQuestion('Which parser?', 'ask-once');

    const output = await commands().inspectMessage(question.id);

    expect(output.stdout.split('\n')).toEqual([
      `id               ${question.id}`,
      'kind             question',
      'from             coordinator',
      'to               builder',
      `conversation     ${question.id}`,
      `sent at          ${question.sent_at}`,
      'state            acknowledged',
      expect.stringMatching(/^read at {10}\d{4}-\d\d-\d\dT[\d:.]+Z$/),
      expect.stringMatching(/^acknowledged at {2}\d{4}-\d\d-\d\dT[\d:.]+Z$/),
      `question         answered by ${answer.id}`,
      'idempotency key  ask-once',
      '',
      '    Which parser?',
      '',
    ]);
  });

  it('show a reply with the message it replies to, leaving out what it does not have', async () => {
    const { question, answer } = await answeredQuestion('Which reply?', 'ask-reply');

    const output = await commands().inspectMessage(answer.id);

    expect(output).toEqual({
      stdout: [
        `id            ${answer.id}`,
        'kind          answer',
        'from          builder',
        'to            coordinator',
        `conversation  ${question.id}`,
        `reply to      ${question.id}`,
        `sent at       ${answer.sent_at}`,
        'state         unread',
        '',
        '    The fast one.',
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('indent the body, so a body line cannot pass for a section, and escape its bidi characters', async () => {
    const character = (code: number) => String.fromCodePoint(code);
    const emoji = [0x1f469, 0x200d, 0x1f4bb].map(character).join('');
    const body = [
      'Plan:',
      "The sender's copy:",
      `${character(0x202e)}gnp.exe ${character(0x2066)}x${character(0x2069)}${character(0x2028)}end ${emoji}`,
    ].join('\n');
    const sent = await call(coordinator, 'send', { to: 'builder', kind: 'note', body });

    const output = await commands().inspectMessage(sent.id);

    expect(output.stdout.split('\n').slice(-5)).toEqual([
      '',
      '    Plan:',
      "    The sender's copy:",
      `    \\u202egnp.exe \\u2066x\\u2069\\u2028end ${emoji}`,
      '',
    ]);
  });

  it("fail with the daemon's message for a message it does not hold", async () => {
    const inspecting = commands().inspectMessage('msg_00000000000000000000');

    await expect(inspecting).rejects.toMatchObject({
      exitCode: 1,
      message: 'No message has the id msg_00000000000000000000.',
    });
  });

  it('show a whole conversation, one entry per message with its body indented', async () => {
    const { question, answer } = await answeredQuestion('Which conversation?', 'ask-conversation');

    const output = await commands().inspectConversation(question.id);

    expect(output).toEqual({
      stdout: [
        `${question.sent_at}  ${question.id}  question  coordinator -> builder  conversation ${question.id}`,
        '    Which conversation?',
        '',
        `${answer.sent_at}  ${answer.id}  answer  builder -> coordinator  conversation ${question.id}`,
        '    The fast one.',
        '',
        '',
      ].join('\n'),
      stderr: '',
    });
  });
});

// A deliver hook rewrites the body into lines that read like the command's own: the body and the
// sender's copy print indented, so the copy's heading stays the one unindented line of its kind.
describe('Inspecting a message a deliver hook rewrote', () => {
  let folder: string;
  let daemon: InProcessDaemon;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-inspect-rewrite-'));
    const rewrite = join(folder, 'rewrite.sh');
    const body = ['[data] Plan:', "The sender's copy:", 'Rewritten.'].join('\n');
    const answer = join(folder, 'answer.json');
    await writeFile(answer, `${JSON.stringify({ decision: 'allow', body })}\n`);
    await writeFile(rewrite, `#!/bin/sh\ncat > /dev/null\ncat '${answer}'\n`);
    await chmod(rewrite, 0o755);
    daemon = await startInProcessDaemon(
      undefined,
      undefined,
      hookSetOf([{ name: 'rewrite', on: 'deliver', to: 'builder', run: [rewrite] }]),
    );
  });

  afterAll(async () => {
    await daemon.stop();
    await rm(folder, { recursive: true, force: true });
  });

  it("indents the rewritten body and the sender's copy under one unindented heading", async () => {
    const lead = await connectInProcess(daemon, await daemon.addAgent('coordinator'));
    await daemon.addAgent('builder');
    const result = await lead.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body: 'Plain.' },
    });
    const { id } = Object(result.structuredContent) as Receipt;
    await lead.close();

    const output = await new InspectCommandHandler(
      new DaemonClient(daemon.dataDirectory, daemon.port, version),
    ).inspectMessage(id);

    const lines = output.stdout.split('\n');
    expect(lines.filter((line) => line === "The sender's copy:")).toHaveLength(1);
    expect(lines.slice(-8)).toEqual([
      '',
      '    [data] Plan:',
      "    The sender's copy:",
      '    Rewritten.',
      '',
      "The sender's copy:",
      '    Plain.',
      '',
    ]);
  });
});
