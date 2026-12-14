import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeInterleavedTransaction } from '@/messaging/tests/fakes/FakeInterleavedTransaction';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';
import {
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from '@/shared/tests/integration/inProcessDaemon';
import {
  type ScriptedClaudeCodeInbox,
  startScriptedClaudeCodeInbox,
} from '@/wake/tests/fakes/ScriptedClaudeCodeInbox';

// The daemon's own wiring of delivery hints, through Factory.createDaemonRequestHandler, with its
// transaction wrapped: a request of the builder's old session reports a Claude Code socket in its
// headers and an OpenCode session in its tool call's metadata, and a rotation of the builder
// commits just before or just after the k-th transaction that request opens, k = 1 to N, N counted
// on a dry run.
// Then the lead sends the builder news: no route reaches the builder, so nothing is posted to the
// socket and the OpenCode route tries no wake (it would log its failure: no service runs here).
// Two control agents get news after the builder, one reached through its socket and one through
// OpenCode alone: once both have, what the builder's routes would do has happened too.
const started: { daemon: InProcessDaemon; inbox: ScriptedClaudeCodeInbox; state: string }[] = [];
afterEach(async () => {
  for (const { daemon, inbox, state } of started.splice(0)) {
    await daemon.stop();
    inbox.stop();
    await rm(state, { recursive: true, force: true });
  }
});

const toolCall = (token: string, name: string, args: object, meta: object, headers: object = {}) =>
  new Request('http://127.0.0.1/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'tools/call',
      'mcp-name': name,
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name,
        arguments: args,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0.0.0' },
          'io.modelcontextprotocol/clientCapabilities': {},
          ...meta,
        },
      },
    }),
  });

const world = async () => {
  const state = await mkdtemp(join(tmpdir(), 'ripple-hints-state-'));
  const before = process.env.XDG_STATE_HOME;
  // OpenCode's service file would be here: there is none, so a wake through it fails and logs.
  process.env.XDG_STATE_HOME = state;
  let transaction: FakeInterleavedTransaction | undefined;
  const daemon = await startInProcessDaemon(undefined, 200, undefined, ':memory:', {
    wake: ['claude-code', 'opencode'],
    transactionOf: (store) => {
      transaction = new FakeInterleavedTransaction(new SqliteTransaction(store));
      return transaction;
    },
  });
  process.env.XDG_STATE_HOME = before;
  const inbox = await startScriptedClaudeCodeInbox();
  started.push({ daemon, inbox, state });
  const operator = OperatorToken.parseFile(
    await readFile(join(daemon.dataDirectory, 'operator.token'), 'utf8'),
  ).token;
  const tokens = {
    lead: await daemon.addAgent('lead'),
    builder: await daemon.addAgent('builder'),
    control: await daemon.addAgent('control'),
    reached: await daemon.addAgent('reached'),
  };
  const send = (url: string, init: RequestInit) => daemon.fetch(url, init);
  const serve = (request: Request) => send(request.url, request);
  await serve(
    toolCall(tokens.control, 'agents', {}, {}, { 'ripple-claude-code-socket': inbox.path }),
  );
  // Reached through OpenCode alone: its failed wake, logged, is the barrier for that route.
  await serve(toolCall(tokens.reached, 'agents', {}, { 'ai.opencode/sessionID': 'ses_reached' }));
  const rotateBuilder = async () => {
    await send(`${daemon.mcpUrl.replace('/mcp', '')}/operator/agents/builder/rotate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'ripple-version': version },
    });
  };
  const oldSessionCall = () =>
    serve(
      toolCall(
        tokens.builder,
        'agents',
        {},
        { 'ai.opencode/sessionID': 'ses_old' },
        { 'ripple-claude-code-socket': inbox.path },
      ),
    );
  const newsFromLead = async () => {
    for (const to of ['builder', 'control', 'reached']) {
      await serve(toolCall(tokens.lead, 'send', { to, kind: 'note', body: 'Ready.' }, {}));
    }
  };
  return {
    transaction: () => transaction as FakeInterleavedTransaction,
    inbox,
    rotateBuilder,
    oldSessionCall,
    newsFromLead,
  };
};

const waitFor = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

describe("The daemon's delivery hints and a rotation", () => {
  it('reaches the builder through no route once a rotation committed just before or just after any transaction of its old request', async () => {
    const dryRun = await world();
    // Interleaving at 0 commits nothing and starts the count from this request.
    dryRun.transaction().interleave(0, async () => {});
    await dryRun.oldSessionCall();
    const transactions = Array.from(
      { length: dryRun.transaction().opened },
      (_, index) => index + 1,
    );

    const outcomes = [];
    const places = transactions.flatMap((k) => [
      { k, place: 'before' as const },
      { k, place: 'after' as const },
    ]);
    for (const { k, place } of places) {
      const run = await world();
      const stderr = spyOn(console, 'error').mockImplementation(() => {});
      if (place === 'before') {
        run.transaction().interleave(k, run.rotateBuilder);
      } else {
        run.transaction().interleaveAfter(k, run.rotateBuilder);
      }
      await run.oldSessionCall();
      await run.newsFromLead();
      const logged = () => stderr.mock.calls.map((call) => String(call[0]));
      await waitFor(
        () =>
          run.inbox.posts.length > 0 &&
          logged().some((line) => line.includes('opencode wake for reached')),
      );
      const lines = logged();
      stderr.mockRestore();
      outcomes.push({
        posts: run.inbox.posts.filter((post) => post.includes('for builder')).length,
        openCodeTries: lines.filter((line) => line.includes('opencode wake for builder')).length,
        controlPosted: run.inbox.posts.some((post) => post.includes('for control')),
        openCodeBarrier: lines.some((line) => line.includes('opencode wake for reached')),
      });
    }

    expect(transactions.length).toBeGreaterThanOrEqual(4);
    expect(outcomes).toEqual(
      places.map(() => ({
        posts: 0,
        openCodeTries: 0,
        controlPosted: true,
        openCodeBarrier: true,
      })),
    );
  });

  it('reaches the builder through its socket when nothing was rotated, which shows the wiring records it', async () => {
    const run = await world();
    const stderr = spyOn(console, 'error').mockImplementation(() => {});

    await run.oldSessionCall();
    await run.newsFromLead();
    await waitFor(() => run.inbox.posts.length > 1);
    stderr.mockRestore();

    expect(run.inbox.posts.filter((post) => post.includes('for builder'))).toHaveLength(1);
  });
});
