import { Database } from 'bun:sqlite';
import { describe, expect, it, mock } from 'bun:test';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteContactRepository } from '@/messaging/infrastructure/adapters/SqliteContactRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { SqliteRefusalRepository } from '@/messaging/infrastructure/adapters/SqliteRefusalRepository';
import { MessagingFactory } from '@/messaging/infrastructure/MessagingFactory';
import { AcknowledgeToolHandler } from '@/messaging/infrastructure/mcp/AcknowledgeToolHandler';
import { callTool, type McpTool } from '@/messaging/infrastructure/mcp/McpTool';
import { ReadToolHandler } from '@/messaging/infrastructure/mcp/ReadToolHandler';
import { ReplyToolHandler } from '@/messaging/infrastructure/mcp/ReplyToolHandler';
import { SendToolHandler } from '@/messaging/infrastructure/mcp/SendToolHandler';
import { WaitToolHandler } from '@/messaging/infrastructure/mcp/WaitToolHandler';
import { WithdrawToolHandler } from '@/messaging/infrastructure/mcp/WithdrawToolHandler';
import { FakeInterleavedTransaction } from '@/messaging/tests/fakes/FakeInterleavedTransaction';
import { FixedClock } from '@/messaging/tests/fakes/FixedClock';
import { QuietAuditEvents } from '@/messaging/tests/fakes/QuietAuditEvents';
import { QuietNewsSignal } from '@/messaging/tests/fakes/QuietNewsSignal';
import { UnservedNewsRequests } from '@/messaging/tests/fakes/UnservedNewsRequests';
import { UnstartableCommandHooks } from '@/messaging/tests/fakes/UnstartableCommandHooks';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { tokenRefusal } from '@/messaging/tests/unit/testTokens';
import { migrations } from '@/shared/infrastructure/sqlite/migrations';
import { SqliteTransaction } from '@/shared/infrastructure/sqlite/SqliteTransaction';
import { connectInProcess, startInProcessDaemon } from '@/shared/tests/integration/inProcessDaemon';

// Issue #271: an operator's removal or rotation can commit between the authentication of an /mcp
// request and its tool's transaction. The write tools run over a transaction that commits that
// change at the moment they open theirs, and the store's own count of changed rows shows what the
// tool wrote after it.
type WriteTool = 'send' | 'reply' | 'read' | 'acknowledge' | 'withdraw' | 'wait';

const createStore = async () => {
  const database = new Database(':memory:', { strict: true });
  for (const migration of migrations) {
    database.run(migration);
  }
  const agentRepository = new SqliteAgentRepository(database);
  const messageRepository = new SqliteMessageRepository(database);
  const committing = new SqliteTransaction(database);
  const transaction = new FakeInterleavedTransaction(committing);
  const clock = new FixedClock(new Date('2026-12-11T09:30:00.000Z'));
  const ports = {
    agentRepository,
    contactRepository: new SqliteContactRepository(database),
    refusalRepository: new SqliteRefusalRepository(database),
    hookSet: hookSetOf([]),
    commandHooks: new UnstartableCommandHooks(),
    auditEvents: new QuietAuditEvents(),
    messageRepository,
    clock,
    newsSignal: new QuietNewsSignal(),
    notifier: { notify: mock(), forget: mock() },
    newsRequests: new UnservedNewsRequests(),
  };
  const useCases = MessagingFactory.createUseCases({ ...ports, transaction });
  const tools: Record<WriteTool, McpTool> = {
    send: new SendToolHandler(useCases.sendMessage),
    reply: new ReplyToolHandler(useCases.replyToMessage),
    read: new ReadToolHandler(useCases.readMessages),
    acknowledge: new AcknowledgeToolHandler(useCases.acknowledgeMessages),
    withdraw: new WithdrawToolHandler(useCases.withdrawQuestion),
    wait: new WaitToolHandler(useCases.waitForNews),
  };
  // The operator's changes commit at once, outside the interleaving.
  const { addAgent, removeAgent, rotateAgentToken } = MessagingFactory.createUseCases({
    ...ports,
    transaction: committing,
  });
  const tokens = {
    coordinator: await addAgent.execute('coordinator'),
    'builder-1': await addAgent.execute('builder-1'),
  };
  const changedRows = () =>
    database.query<{ count: number }, []>('select total_changes() as count').get()?.count ?? 0;
  return { tools, tokens, transaction, removeAgent, rotateAgentToken, changedRows };
};

type Store = Awaited<ReturnType<typeof createStore>>;
type Agent = keyof Store['tokens'];

const call = (
  store: Store,
  tool: WriteTool,
  args: Record<string, unknown>,
  token: string,
): Promise<CallToolResult> =>
  callTool(store.tools[tool], 'builder-1', args, { token, abort: new AbortController().signal });

// A call the arrangement makes, with the agent's current token: the id of the message it stored.
const arrangeAs = async (
  store: Store,
  agent: Agent,
  tool: 'send' | 'reply',
  args: Record<string, unknown>,
): Promise<string> => {
  const result = await callTool(store.tools[tool], agent, args, {
    token: store.tokens[agent],
    abort: new AbortController().signal,
  });
  if (result.isError) {
    throw new Error(`The arranged call was refused: ${JSON.stringify(result.content)}`);
  }
  return String((result.structuredContent as Record<string, unknown>).id);
};

const refusalOf = (result: CallToolResult) => {
  const [block] = result.content;
  return result.isError && block?.type === 'text' ? JSON.parse(block.text).error : 'no refusal';
};

const argumentRefusal = (argument: string) => ({
  code: 'invalid_argument',
  argument,
  message: expect.stringMatching(new RegExp(`^${argument} \\S.*\\.$`)),
});

// Each row arranges, with current tokens, a call by builder-1 that a token gone out of date must
// not make, and returns its arguments. withNewToken is what the same call does with the token a
// rotation gave: `writes` proves the arranged call writes, so its refusal is not vacuous.
type Row = {
  tool: WriteTool;
  call: string;
  arrange: (store: Store) => Promise<Record<string, unknown>>;
  withNewToken: 'writes' | 'replays' | Record<string, unknown>;
};

const noteToBuilder = (store: Store) =>
  arrangeAs(store, 'coordinator', 'send', { to: 'builder-1', kind: 'note', body: 'Go.' });

const question = { to: 'coordinator', kind: 'question', body: 'Which parser?' };

const unknownMessage = `msg_${'0'.repeat(20)}`;

const unknownToCurrentToken = { code: 'message_unknown', id: unknownMessage };

const rows: Row[] = [
  { tool: 'send', call: 'a question', arrange: async () => question, withNewToken: 'writes' },
  {
    tool: 'send',
    call: 'the idempotency key of an earlier send',
    arrange: async (store) => {
      const keyed = { ...question, idempotency_key: 'ask-1' };
      await arrangeAs(store, 'builder-1', 'send', keyed);
      return keyed;
    },
    withNewToken: 'replays',
  },
  {
    tool: 'reply',
    call: 'a note to a note it received',
    arrange: async (store) => ({
      message: await noteToBuilder(store),
      kind: 'note',
      body: 'On it.',
    }),
    withNewToken: 'writes',
  },
  {
    tool: 'reply',
    call: 'the idempotency key of an earlier reply',
    arrange: async (store) => {
      const keyed = {
        message: await noteToBuilder(store),
        kind: 'note',
        body: 'On it.',
        idempotency_key: 'reply-1',
      };
      await arrangeAs(store, 'builder-1', 'reply', keyed);
      return keyed;
    },
    withNewToken: 'replays',
  },
  {
    tool: 'reply',
    call: 'an answer to a question it owed',
    arrange: async (store) => ({
      message: await arrangeAs(store, 'coordinator', 'send', { ...question, to: 'builder-1' }),
      kind: 'answer',
      body: 'The fast one.',
    }),
    withNewToken: 'writes',
  },
  {
    tool: 'reply',
    call: 'a note to an unknown message',
    arrange: async () => ({ message: unknownMessage, kind: 'note', body: 'On it.' }),
    withNewToken: unknownToCurrentToken,
  },
  {
    tool: 'read',
    call: 'its oldest unread messages',
    arrange: async (store) => {
      await noteToBuilder(store);
      return {};
    },
    withNewToken: 'writes',
  },
  {
    tool: 'read',
    call: 'a message it names',
    arrange: async (store) => ({ ids: [await noteToBuilder(store)] }),
    withNewToken: 'writes',
  },
  {
    tool: 'read',
    call: 'an unknown message',
    arrange: async () => ({ ids: [unknownMessage] }),
    withNewToken: unknownToCurrentToken,
  },
  {
    tool: 'acknowledge',
    call: 'an open message',
    arrange: async (store) => ({ ids: [await noteToBuilder(store)] }),
    withNewToken: 'writes',
  },
  {
    tool: 'acknowledge',
    call: 'an unknown message',
    arrange: async () => ({ ids: [unknownMessage] }),
    withNewToken: unknownToCurrentToken,
  },
  {
    tool: 'withdraw',
    call: 'its question',
    arrange: async (store) => ({ question: await arrangeAs(store, 'builder-1', 'send', question) }),
    withNewToken: 'writes',
  },
  {
    tool: 'withdraw',
    call: 'an unknown question',
    arrange: async () => ({ question: unknownMessage }),
    withNewToken: unknownToCurrentToken,
  },
  {
    tool: 'wait',
    call: 'news, without waiting',
    arrange: async (store) => {
      await noteToBuilder(store);
      return { timeout_seconds: 0 };
    },
    withNewToken: 'writes',
  },
];

// Arguments a tool refuses before it opens any transaction.
const invalidArguments = [
  ['send', 'an unknown kind', 'kind', { ...question, kind: 'gossip' }],
  ['reply', 'an unknown kind', 'kind', { message: unknownMessage, kind: 'gossip', body: 'On it.' }],
  ['read', 'an id that is not a message id', 'ids', { ids: ['not-an-id'] }],
  ['acknowledge', 'an empty list of ids', 'ids', { ids: [] }],
  ['withdraw', 'a question id that is not a message id', 'question', { question: 'not-an-id' }],
  ['wait', 'a timeout over 600 seconds', 'timeout_seconds', { timeout_seconds: 601 }],
] as const;

const changes = [
  { change: 'was removed', commit: (store: Store) => store.removeAgent.execute('builder-1') },
  {
    change: 'had its token rotated',
    commit: (store: Store) => store.rotateAgentToken.execute('builder-1'),
  },
];

// How many transactions the call opens with a current token: every point where a change can land.
const transactionsOpenedBy = async (row: Row): Promise<number> => {
  const store = await createStore();
  const args = await row.arrange(store);
  store.transaction.opened = 0;
  await call(store, row.tool, args, store.tokens['builder-1']);
  return store.transaction.opened;
};

describe.each(changes)(
  'A write tool whose caller $change after its authentication',
  ({ commit }) => {
    // The token is judged first in every transaction the call opens.
    it.each(rows.map((row) => [`${row.tool}: ${row.call}`, row] as const))(
      '%s gets token_invalid, whichever of its transactions the change lands before, and writes nothing',
      async (_name, row) => {
        const points = await transactionsOpenedBy(row);

        const outcomes = [];
        for (let before = 1; before <= points; before += 1) {
          const store = await createStore();
          const args = await row.arrange(store);
          let unchanged = store.changedRows();
          store.transaction.interleave(before, async () => {
            await commit(store);
            unchanged = store.changedRows();
          });
          const result = await call(store, row.tool, args, store.tokens['builder-1']);
          outcomes.push({
            before,
            refusal: refusalOf(result),
            written: store.changedRows() - unchanged,
          });
        }

        expect(points).toBeGreaterThan(0);
        expect(outcomes).toEqual(
          Array.from({ length: points }, (_, index) => ({
            before: index + 1,
            refusal: tokenRefusal,
            written: 0,
          })),
        );
      },
    );

    // The arguments are judged before the token.
    it.each(invalidArguments)(
      '%s: %s is refused for its %s before the token',
      async (tool, _invalid, argument, args) => {
        const store = await createStore();
        await commit(store);

        const result = await call(store, tool, args, store.tokens['builder-1']);

        expect(refusalOf(result)).toEqual(argumentRefusal(argument));
      },
    );
  },
);

describe('The same calls with the token a rotation gave', () => {
  it.each(
    rows.map((row) => {
      const outcome =
        typeof row.withNewToken === 'string'
          ? row.withNewToken
          : `is refused with ${row.withNewToken.code}`;
      return [`${row.tool}: ${row.call} ${outcome}`, row] as const;
    }),
  )('%s', async (_name, row) => {
    const store = await createStore();
    const args = await row.arrange(store);
    const newToken = await store.rotateAgentToken.execute('builder-1');
    const before = store.changedRows();

    const result = await call(store, row.tool, args, newToken);

    if (typeof row.withNewToken === 'string') {
      expect(refusalOf(result)).toBe('no refusal');
      expect(store.changedRows() > before ? 'writes' : 'replays').toBe(row.withNewToken);
    } else {
      expect(refusalOf(result)).toMatchObject(row.withNewToken);
    }
  });
});

// The read-only hint each tool advertises, as an agent lists the tools.
describe('The table of write tools', () => {
  it('has a row for every tool that is not read-only', async () => {
    const daemon = await startInProcessDaemon();
    const client = await connectInProcess(daemon, await daemon.addAgent('builder-1'));
    const { tools } = await client.listTools();
    await client.close();
    await daemon.stop();
    const writeTools = tools
      .filter((tool) => !tool.annotations?.readOnlyHint)
      .map((tool) => tool.name);

    expect(writeTools.filter((tool) => !rows.some((row) => row.tool === tool))).toEqual([]);
    expect(writeTools).toContain('send');
  });
});
