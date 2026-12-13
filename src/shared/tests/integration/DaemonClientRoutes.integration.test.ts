import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import { pageSize } from '@/messaging/domain/services/messagePage';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { Maybe } from '@/shared/domain/Maybe';
import type { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { readOnceSettled } from '@/shared/tests/e2e/daemonProcess';
import {
  type Around,
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from './inProcessDaemon';

// The client against the daemon's real request handler, served in this process. The daemon is
// shared by the whole file, so each test owns the agent names it uses. A test may put a fault
// around the handler for itself.
describe("The daemon client on the operator API's routes", () => {
  let daemon: InProcessDaemon;
  const passThrough: Around = (_request, next) => next();
  let fault = passThrough;
  const client = () => new DaemonClient(daemon.dataDirectory, daemon.port, version);
  // A fault that never answers the requests it picks, and resolves `held` at the first one.
  const holding = (picks: (url: URL) => boolean) => {
    const held = Promise.withResolvers<void>();
    fault = (request, next) => {
      if (!picks(new URL(request.url))) {
        return next();
      }
      held.resolve();
      return new Promise<Response>(() => {});
    };
    return held.promise;
  };

  beforeAll(async () => {
    // The listings page through more messages of one pair than loop-guard lets through (ADR 0025).
    daemon = await startInProcessDaemon(
      (request, next) => fault(request, next),
      undefined,
      hookSetOf([{ name: 'loop-guard', off: true }]),
    );
  });

  afterEach(() => {
    fault = passThrough;
  });

  afterAll(async () => {
    await daemon.stop();
  });

  it('adds an agent, giving its token, and lists it active, never seen and not waiting', async () => {
    const token = await client().addAgent('added');

    const agents = await client().listAgents();

    expect(token).toStartWith('rpl_');
    expect(agents).toContainEqual({
      name: 'added',
      status: 'active',
      lastSeenAt: Maybe.none(),
      waiting: false,
    });
  });

  it('rotates the token of an agent, so that the old one is refused', async () => {
    const added = await daemon.addAgent('rotated');

    const rotated = await client().rotateAgent('rotated');

    expect(rotated).not.toBe(added);
    expect(rotated).toStartWith('rpl_');
    await expect(connectInProcess(daemon, added)).rejects.toThrow('(HTTP 401)');
    await (await connectInProcess(daemon, rotated)).close();
  });

  it('removes an agent, then says it was already removed', async () => {
    await daemon.addAgent('removed');

    const removals = [await client().removeAgent('removed'), await client().removeAgent('removed')];

    expect(removals).toEqual([
      { abandoned: 0, rejected: 0, alreadyRemoved: false },
      { abandoned: 0, rejected: 0, alreadyRemoved: true },
    ]);
  });

  it('counts the pending questions a removal abandoned', async () => {
    const asker = await connectInProcess(daemon, await daemon.addAgent('asker'));
    await daemon.addAgent('leaving');
    await asker.callTool({
      name: 'send',
      arguments: { to: 'leaving', kind: 'question', body: 'Which parser?' },
    });

    const removal = await client().removeAgent('leaving');
    await asker.close();

    expect(removal).toEqual({ abandoned: 1, rejected: 0, alreadyRemoved: false });
  });

  it('names both versions and tells the operator to restart the daemon on a version mismatch', async () => {
    const listing = new DaemonClient(daemon.dataDirectory, daemon.port, '0.0.1').listAgents();

    await expect(listing).rejects.toMatchObject({
      exitCode: 1,
      message: `This ripple is 0.0.1, but the daemon at http://127.0.0.1:${daemon.port} runs ${version}. Restart the daemon with this binary: stop ripple serve, then start it again.`,
    });
  });

  it('points to RIPPLE_DATA_DIR and RIPPLE_PORT when the daemon refuses the operator token', async () => {
    const otherDirectory = await mkdtemp(join(tmpdir(), 'ripple-other-'));
    await OperatorToken.generate().writeTo(otherDirectory, daemon.port);

    const listing = new DaemonClient(otherDirectory, daemon.port, version).listAgents();
    const failure = await listing.catch((error: unknown) => error);
    await rm(otherDirectory, { recursive: true, force: true });

    expect(failure).toMatchObject({
      exitCode: 1,
      message: `The Ripple daemon at http://127.0.0.1:${daemon.port} refused the operator token from ${otherDirectory}. It runs on another data directory: set RIPPLE_DATA_DIR and RIPPLE_PORT to match it.`,
    });
  });

  // Any other refusal: the daemon's message is passed on as it is.
  it("refuses a taken name with the daemon's own message", async () => {
    await daemon.addAgent('taken');

    const adding = client().addAgent('taken');

    await expect(adding).rejects.toMatchObject({
      exitCode: 1,
      message:
        'The name "taken" is taken. Names are never reissued, even after removal: choose another.',
    });
  });

  it('reaches the route of an agent or message whose name holds a slash, which the daemon refuses', async () => {
    const calls = [
      client().rotateAgent('a/b'),
      client().removeAgent('a/b'),
      client().listInbox('a/b'),
      client().search('a/b', [['text', 'parser']]),
      client().showMessage('a/b'),
      client().listConversation('a/b'),
    ];

    const failures = await Promise.all(
      calls.map((call) =>
        call.then(
          (): (string | number)[] => ['answered'],
          (error: CommandFailure) => [error.exitCode, error.message],
        ),
      ),
    );

    // Plain values: Bun's toMatchObject passes an expected object repeated in one array unchecked.
    const unknownAgent = [1, 'No agent is named "a/b". ripple agent list shows the agents.'];
    const notMessageId = [
      1,
      'id must be a message id: msg_ and 20 characters of 0-9 and a-z, without i, l, o and u.',
    ];
    expect(failures).toEqual([
      unknownAgent,
      unknownAgent,
      unknownAgent,
      unknownAgent,
      notMessageId,
      notMessageId,
    ]);
  });

  it('lists when an agent was last seen, and that it is waiting while blocked in wait', async () => {
    const waiter = await connectInProcess(daemon, await daemon.addAgent('waiter'));
    const nudger = await connectInProcess(daemon, await daemon.addAgent('nudger'));
    const waiting = waiter.callTool({ name: 'wait', arguments: { timeout_seconds: 5 } });

    const listed = await readOnceSettled(
      () => client().listAgents(),
      (agents) => agents.some((agent) => agent.name === 'waiter' && agent.waiting),
      2_000,
    );
    // A note ends the wait at once.
    await nudger.callTool({ name: 'send', arguments: { to: 'waiter', kind: 'note', body: 'Up.' } });
    await waiting;
    await waiter.close();
    await nudger.close();

    expect(listed.find((agent) => agent.name === 'waiter')).toMatchObject({
      lastSeenAt: Maybe.some(expect.stringMatching(/^\d{4}-\d\d-\d\dT/)),
      waiting: true,
    });
  });

  describe('for messages', () => {
    let sender: Client;
    // More than a page of notes to crowded, in the order they were sent, after one note that does
    // not say Crowded.
    const crowded: string[] = [];
    let unlike = '';
    const send = async (from: Client, to: string, kind: string, body = `A ${kind}.`) => {
      const result = await from.callTool({ name: 'send', arguments: { to, kind, body } });
      return Object(result.structuredContent) as { id: string; sent_at: string };
    };

    beforeAll(async () => {
      sender = await connectInProcess(daemon, await daemon.addAgent('sender'));
      await daemon.addAgent('reader');
      await daemon.addAgent('empty');
      await daemon.addAgent('crowded');
      unlike = (await send(sender, 'crowded', 'note', 'Unlike the others.')).id;
      for (let index = 0; index <= pageSize; index += 1) {
        crowded.push((await send(sender, 'crowded', 'note', `Crowded ${index}.`)).id);
      }
    });

    afterAll(async () => {
      await sender.close();
    });

    it('lists an empty inbox', async () => {
      const inbox = await client().listInbox('empty');

      expect(inbox).toEqual([]);
    });

    it('lists the open messages of an inbox, with the state of each question', async () => {
      const note = await send(sender, 'reader', 'note');
      const question = await send(sender, 'reader', 'question');

      const inbox = await client().listInbox('reader');

      expect(inbox).toEqual([
        {
          id: note.id,
          sentAt: note.sent_at,
          from: 'sender',
          kind: 'note',
          state: 'unread',
          conversation: note.id,
          question: Maybe.none(),
        },
        {
          id: question.id,
          sentAt: question.sent_at,
          from: 'sender',
          kind: 'question',
          state: 'unread',
          conversation: question.id,
          question: Maybe.some({ state: 'pending', answer: Maybe.none() }),
        },
      ]);
    });

    it('lists every page of an inbox, in order', async () => {
      const inbox = await client().listInbox('crowded');

      expect(inbox.map((summary) => summary.id)).toEqual([unlike, ...crowded]);
    });

    it('searches by text, sender and kind, and finds nothing when nothing matches', async () => {
      const other = await connectInProcess(daemon, await daemon.addAgent('other'));
      await daemon.addAgent('searched');
      const note = await send(sender, 'searched', 'note', 'The parser bug.');
      const question = await send(other, 'searched', 'question', 'Which one?');
      await other.close();

      const found = await Promise.all(
        (
          [
            [['text', 'parser']],
            [['from', 'other']],
            [['kind', 'question']],
            [['text', 'nowhere']],
          ] as [string, string][][]
        ).map((criteria) => client().search('searched', criteria)),
      );

      expect(found.map((matches) => matches.map((match) => match.id))).toEqual([
        [note.id],
        [question.id],
        [question.id],
        [],
      ]);
      expect(found[1]).toEqual([
        {
          id: question.id,
          sentAt: question.sent_at,
          from: 'other',
          to: 'searched',
          kind: 'question',
          state: 'unread',
          conversation: question.id,
          question: Maybe.some({ state: 'pending', answer: Maybe.none() }),
        },
      ]);
    });

    // The note that does not match is older than the first page: only a later page asked without
    // the criteria would find it.
    it('searches every page, asking each with the same criteria', async () => {
      const found = await client().search('crowded', [['text', 'Crowded']]);

      expect(found.map((match) => match.id)).toEqual(crowded.toReversed());
    });

    it('shows an answered question with every field the daemon holds for it', async () => {
      const asker = await connectInProcess(daemon, await daemon.addAgent('asker-2'));
      const answerer = await connectInProcess(daemon, await daemon.addAgent('answerer'));
      const asked = await asker.callTool({
        name: 'send',
        arguments: {
          to: 'answerer',
          kind: 'question',
          body: 'Which parser?\n\nThe fast one?',
          idempotency_key: 'ask-once',
        },
      });
      const question = Object(asked.structuredContent) as { id: string; sent_at: string };
      await answerer.callTool({ name: 'read', arguments: { ids: [question.id] } });
      const answered = await answerer.callTool({
        name: 'reply',
        arguments: { message: question.id, kind: 'answer', body: 'The fast one.' },
      });
      const answer = Object(answered.structuredContent) as { id: string; sent_at: string };
      await asker.close();
      await answerer.close();

      const shown = [
        await client().showMessage(question.id),
        await client().showMessage(answer.id),
      ];

      expect(shown).toEqual([
        {
          id: question.id,
          kind: 'question',
          from: 'asker-2',
          to: 'answerer',
          conversation: question.id,
          replyTo: Maybe.none(),
          sentAt: question.sent_at,
          state: 'acknowledged',
          question: Maybe.some({ state: 'answered', answer: Maybe.some(answer.id) }),
          hook: Maybe.none(),
          reason: Maybe.none(),
          trust: Maybe.none(),
          senderBody: Maybe.none(),
          body: 'Which parser?\n\nThe fast one?',
          readAt: Maybe.some(expect.any(String)),
          acknowledgedAt: Maybe.some(expect.any(String)),
          idempotencyKey: Maybe.some('ask-once'),
        },
        {
          id: answer.id,
          kind: 'answer',
          from: 'answerer',
          to: 'asker-2',
          conversation: question.id,
          replyTo: Maybe.some(question.id),
          sentAt: answer.sent_at,
          state: 'unread',
          question: Maybe.none(),
          hook: Maybe.none(),
          reason: Maybe.none(),
          trust: Maybe.none(),
          senderBody: Maybe.none(),
          body: 'The fast one.',
          readAt: Maybe.none(),
          acknowledgedAt: Maybe.none(),
          idempotencyKey: Maybe.none(),
        },
      ]);
    });

    it("refuses an unknown message with the daemon's message", async () => {
      const showing = client().showMessage('msg_00000000000000000000');

      await expect(showing).rejects.toMatchObject({
        exitCode: 1,
        message: 'No message has the id msg_00000000000000000000.',
      });
    });

    it('lists a conversation oldest first', async () => {
      const opener = await connectInProcess(daemon, await daemon.addAgent('opener'));
      const responder = await connectInProcess(daemon, await daemon.addAgent('responder'));
      const first = await send(opener, 'responder', 'note', 'Turn 0.');
      const turns = [first.id];
      const speakers = [responder, opener];
      for (let index = 1; index <= 2; index += 1) {
        const replied = await speakers[index % 2]?.callTool({
          name: 'reply',
          arguments: { message: turns.at(-1), kind: 'note', body: `Turn ${index}.` },
        });
        turns.push(Object(replied?.structuredContent).id);
      }
      await opener.close();
      await responder.close();

      const conversation = await client().listConversation(first.id);

      expect(conversation.map((message) => message.id)).toEqual(turns);
      expect(conversation[0]).toEqual({
        id: first.id,
        kind: 'note',
        from: 'opener',
        to: 'responder',
        conversation: first.id,
        sentAt: first.sent_at,
        body: 'Turn 0.',
      });
    });

    it('lists the last messages, then every message after one, over every page', async () => {
      const held = await client().messagesAfter(Maybe.none(), new AbortController().signal);
      const ids = held.map((message) => message.id);

      const lastThree = await client().lastMessages(3, new AbortController().signal);
      const afterFirst = await client().messagesAfter(
        Maybe.some(String(ids[0])),
        new AbortController().signal,
      );

      expect(ids.length).toBeGreaterThan(pageSize);
      expect(lastThree.map((message) => message.id)).toEqual(ids.slice(-3));
      expect(afterFirst.map((message) => message.id)).toEqual(ids.slice(1));
    });

    it('stops when its signal aborts while a later page is still unanswered', async () => {
      const held = holding((url) => url.searchParams.has('cursor'));
      const stop = new AbortController();
      const listing = client().messagesAfter(Maybe.none(), stop.signal);
      await held;

      stop.abort();
      const failure = await listing.catch((error: unknown) => error);

      expect(failure).toMatchObject({ name: 'AbortError' });
    });

    it('ends a list of messages aborted before its request is answered as an abort, not an unreachable daemon', async () => {
      const stop = new AbortController();
      const listing = client().messagesAfter(Maybe.none(), stop.signal);

      stop.abort();
      const failure = await listing.catch((error: unknown) => error);

      expect(failure).toMatchObject({ name: 'AbortError' });
    });
  });
});
