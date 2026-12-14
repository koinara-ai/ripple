import { describe, expect, it } from 'bun:test';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { InMemoryMessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { deliveryHintsOf } from '@/messaging/infrastructure/mcp/deliveryHints';
import { FakeInterleavedTransaction } from '@/messaging/tests/fakes/FakeInterleavedTransaction';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { inMemoryUseCases } from '@/messaging/tests/unit/inMemoryUseCases';
import { tokenHashOf, tokenOf } from '@/messaging/tests/unit/testTokens';
import { DomainError } from '@/shared/domain/DomainError';
import { ClaudeCodeHints } from '@/wake/infrastructure/adapters/claude-code/ClaudeCodeHints';
import { ClaudeCodeNotifier } from '@/wake/infrastructure/adapters/claude-code/ClaudeCodeNotifier';
import { HerdrHints } from '@/wake/infrastructure/adapters/herdr/HerdrHints';
import { HerdrNotifier } from '@/wake/infrastructure/adapters/herdr/HerdrNotifier';
import { OpenCodeHints } from '@/wake/infrastructure/adapters/opencode/OpenCodeHints';
import { OpenCodeNotifier } from '@/wake/infrastructure/adapters/opencode/OpenCodeNotifier';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';
import { WakeRoutes } from '@/wake/infrastructure/WakeRoutes';

type UseCases = ReturnType<typeof inMemoryUseCases>;

const builder = AgentName.create('builder');

// What each route sent anywhere: a typed pointer, a post or a prompt.
const routesRecording = (countNews: () => Promise<{ unread: number; other: number }>) => {
  const sent: string[] = [];
  const herdr = new HerdrNotifier(
    new HerdrHints(),
    {
      status: async () => 'idle',
      prompt: async (hint) => {
        sent.push(`herdr ${hint.pane}`);
      },
      watch: () => () => undefined,
      close: () => undefined,
    },
    countNews,
    () => undefined,
  );
  const claudeCode = new ClaudeCodeNotifier(
    new ClaudeCodeHints(),
    {
      post: async (socket) => {
        sent.push(`claude-code ${socket}`);
      },
      close: () => undefined,
    },
    countNews,
    () => undefined,
  );
  const service = { url: new URL('http://127.0.0.1:4096'), authorization: 'x' };
  const openCode = new OpenCodeNotifier(
    new OpenCodeHints(),
    {
      service: async () => service,
      activeSessions: async () => new Set<string>(),
      waitsOnPerson: async () => false,
      prompt: async (_service, session) => {
        sent.push(`opencode ${session}`);
      },
      watch: () => () => undefined,
      close: () => undefined,
    },
    countNews,
    { log: () => undefined },
  );
  return { sent, herdr, claudeCode, openCode };
};

// Each way a request records a hint, as the daemon's request handler runs it: authentication,
// the seen mark, then the record, each in its own transaction.
const paths: [
  string,
  (hints: ReturnType<typeof deliveryHintsOf>, token: string) => Promise<void>,
  (routes: ReturnType<typeof routesRecording>) => WakeRoute,
  'headers' | 'tool call',
][] = [
  [
    'Herdr headers',
    (hints, token) =>
      hints.fromHeaders('builder', token, new Headers({ 'Ripple-Herdr-Pane': 'w1:p2' })),
    ({ herdr }) => herdr,
    'headers',
  ],
  [
    'Claude Code headers',
    (hints, token) =>
      hints.fromHeaders(
        'builder',
        token,
        new Headers({ 'Ripple-Claude-Code-Socket': '/run/old.sock' }),
      ),
    ({ claudeCode }) => claudeCode,
    'headers',
  ],
  [
    'an OpenCode tool call',
    (hints, token) => hints.fromToolCall('builder', token, { 'ai.opencode/sessionID': 'ses_old' }),
    ({ openCode }) => openCode,
    'tool call',
  ],
];

const world = (routeOf: (routes: ReturnType<typeof routesRecording>) => WakeRoute) => {
  const agentRepository = new InMemoryAgentRepository(
    ['lead', 'builder'].map((name) => Agent.register(AgentName.create(name), tokenHashOf(name))),
  );
  const transaction = new FakeInterleavedTransaction(new ImmediateTransaction());
  let useCases: UseCases | undefined;
  const recording = routesRecording(() => (useCases as UseCases).countNews.execute('builder'));
  const route = routeOf(recording);
  const deliveries: Promise<void>[] = [];
  const routes = new WakeRoutes([
    {
      reaches: (agent) => route.reaches(agent),
      notify: (agent) => {
        deliveries.push(
          (route as unknown as { deliver: (agent: AgentName) => Promise<void> }).deliver(agent),
        );
      },
      recordHint: (agentName, headers) => route.recordHint(agentName, headers),
      recordToolCall: (agentName, meta) => route.recordToolCall(agentName, meta),
      forget: (agent) => route.forget(agent),
      close: () => route.close(),
    },
  ]);
  useCases = inMemoryUseCases({
    agentRepository,
    messageRepository: new InMemoryMessageRepository(),
    transaction,
    notifier: routes,
  });
  const hints = deliveryHintsOf(useCases.recordDeliveryHint, routes);
  // A request of the builder's session, as the handler serves it; a refused token ends it.
  const request = async (
    record: (hints: ReturnType<typeof deliveryHintsOf>, token: string) => Promise<void>,
  ) => {
    const token = tokenOf('builder');
    try {
      const agent = await (useCases as UseCases).authenticateAgent.execute(token);
      await (useCases as UseCases).markAgentSeen.execute(agent);
      await record(hints, token);
      return 'served';
    } catch (error) {
      // Refused: the request records nothing, and says why.
      return (error as { code?: string }).code ?? String(error);
    }
  };
  return { useCases, transaction, route, sent: recording.sent, deliveries, request };
};

describe('A delivery hint and a rotation or a removal of its agent', () => {
  for (const [path, record, routeOf, kind] of paths) {
    it.each([
      ['rotation', (useCases: UseCases) => useCases.rotateAgentToken.execute('builder')],
      ['removal', (useCases: UseCases) => useCases.removeAgent.execute('builder')],
    ])(
      `keeps no hint from ${path} once a %s has committed, just before or just after any of its transactions`,
      async (_change, revoke) => {
        const dryRun = world(routeOf);
        const dryRunOutcome = await dryRun.request(record);
        const transactions = Array.from(
          { length: dryRun.transaction.opened },
          (_, index) => index + 1,
        );

        const reached = [];
        const outcomes: string[] = [];
        for (const k of transactions) {
          for (const place of ['before', 'after'] as const) {
            const run = world(routeOf);
            const commitRevoke = async () => {
              await revoke(run.useCases as UseCases);
            };
            if (place === 'before') {
              run.transaction.interleave(k, commitRevoke);
            } else {
              run.transaction.interleaveAfter(k, commitRevoke);
            }
            outcomes.push(await run.request(record));
            reached.push(run.route.reaches(builder));
          }
        }

        expect(dryRun.route.reaches(builder)).toBe(true);
        expect(transactions).toEqual([1, 2, 3]);
        expect(dryRunOutcome).toBe('served');
        // Authentication, the seen mark, then the record. Headers: every revoke up to the record's
        // commit refuses the request with token_invalid, the record's own check included; only one
        // after it is served. A tool call: only authentication refuses; the record swallows the
        // refused token, so the tool that follows refuses it itself.
        expect(outcomes).toEqual(
          transactions.flatMap((k) =>
            (['before', 'after'] as const).map((place) => {
              const refused =
                kind === 'headers' ? k < 3 || place === 'before' : k === 1 && place === 'before';
              return refused ? 'token_invalid' : 'served';
            }),
          ),
        );
        expect(reached).toEqual(transactions.flatMap(() => [false, false]));
      },
    );

    // A removed name is never registered again (ADR 0001), so the old session's hint can only meet
    // news of the same agent after a rotation, before the new session's first request.
    it(`sends nothing to the old session from ${path} after a rotation, for news before the new session's first request`, async () => {
      const run = world(routeOf);
      await run.request(record);
      await (run.useCases as UseCases).rotateAgentToken.execute('builder');

      await (run.useCases as UseCases).sendMessage.execute({
        sender: 'lead',
        token: tokenOf('lead'),
        to: ['builder'],
        kind: 'note',
        body: 'Ready.',
      });
      await Promise.all(run.deliveries);

      expect(run.sent).toEqual([]);
    });

    it(`keeps no hint from ${path} for a removed agent, whose name is never registered again`, async () => {
      const run = world(routeOf);
      await run.request(record);
      await (run.useCases as UseCases).removeAgent.execute('builder');

      const readded = await (run.useCases as UseCases).addAgent.execute('builder').then(
        () => 'registered',
        (error: { code: string }) => error.code,
      );

      expect(readded).toBe('agent_name_taken');
      expect(run.route.reaches(builder)).toBe(false);
    });
  }

  it('lets a tool call go on when its token is refused, recording nothing, and lets any other failure through', async () => {
    const run = world(({ openCode }) => openCode);
    await (run.useCases as UseCases).rotateAgentToken.execute('builder');
    const hints = deliveryHintsOf((run.useCases as UseCases).recordDeliveryHint, {
      recordHint: () => undefined,
      recordToolCall: () => undefined,
    });
    const failing = deliveryHintsOf((run.useCases as UseCases).recordDeliveryHint, {
      recordHint: () => undefined,
      recordToolCall: () => {
        throw new Error('broken route');
      },
    });
    // A refusal of another code is no refused token: it goes through too.
    const refusing = deliveryHintsOf((run.useCases as UseCases).recordDeliveryHint, {
      recordHint: () => undefined,
      recordToolCall: () => {
        throw DomainError.createNotFound('message_unknown', 'No such message.');
      },
    });

    const refused = await hints
      .fromToolCall('builder', tokenOf('builder'), {})
      .then(() => 'went on');
    const otherFailure = await failing.fromToolCall('lead', tokenOf('lead'), {}).then(
      () => 'went on',
      (error: Error) => error.message,
    );

    const otherRefusal = await refusing.fromToolCall('lead', tokenOf('lead'), {}).then(
      () => 'went on',
      (error: { code: string }) => error.code,
    );

    expect([refused, otherFailure, otherRefusal]).toEqual([
      'went on',
      'broken route',
      'message_unknown',
    ]);
    expect(run.route.reaches(builder)).toBe(false);
  });
});
