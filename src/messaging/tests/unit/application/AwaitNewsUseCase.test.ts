import { describe, expect, it } from 'bun:test';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { AwaitNewsUseCase } from '@/messaging/application/AwaitNewsUseCase';
import type { NewsRequests } from '@/messaging/application/ports/NewsRequests';
import { Agent } from '@/messaging/domain/entities/Agent';
import { InMemoryAgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { ImmediateTransaction } from '@/messaging/tests/fakes/ImmediateTransaction';
import { tokenHashOf, tokenOf, tokenRefusal } from '@/messaging/tests/unit/testTokens';

// News requests that record what they were asked, and answer with the counts given.
const recordingRequests = (serves: boolean) => {
  const opened: { agent: string; abort: AbortSignal }[] = [];
  const requests: NewsRequests = {
    serves: () => serves,
    open: async (agent, abort) => {
      opened.push({ agent: agent.value, abort });
      return { news: { unread: 1, other: 0 }, replaced: false };
    },
  };
  return { requests, opened };
};

const createUseCase = async (
  requests: NewsRequests,
  agentRepository = new InMemoryAgentRepository(),
) => {
  await agentRepository.save(Agent.register(AgentName.create('builder'), tokenHashOf('builder')));
  return new AwaitNewsUseCase(
    new AgentLookupService(agentRepository),
    requests,
    new ImmediateTransaction(),
  );
};

describe('Awaiting news', () => {
  it("opens a news request for the caller with its client's abort, and returns how it ended", async () => {
    const { requests, opened } = recordingRequests(true);
    const abort = new AbortController().signal;
    const useCase = await createUseCase(requests);

    const end = await useCase.execute({ agent: 'builder', token: tokenOf('builder') }, abort);

    expect([end, opened]).toEqual([
      { news: { unread: 1, other: 0 }, replaced: false },
      [{ agent: 'builder', abort }],
    ]);
  });

  it('refuses with wake_not_bound when no wake path serves news requests, opening none', async () => {
    const { requests, opened } = recordingRequests(false);
    const useCase = await createUseCase(requests);

    const refusal = useCase.execute(
      { agent: 'builder', token: tokenOf('builder') },
      new AbortController().signal,
    );

    await expect(refusal).rejects.toMatchObject({
      code: 'wake_not_bound',
      message:
        'No wake path of this daemon serves news requests. Its operator adds "in-session" to the wake list.',
    });
    expect(opened).toEqual([]);
  });

  it("refuses a token that is no longer its agent's, opening no request", async () => {
    const { requests, opened } = recordingRequests(true);
    const useCase = await createUseCase(requests);

    const refusal = useCase.execute(
      { agent: 'builder', token: tokenOf('rotated') },
      new AbortController().signal,
    );

    await expect(refusal).rejects.toMatchObject(tokenRefusal);
    expect(opened).toEqual([]);
  });

  // A rotation or a removal that commits while the request is held ends it (Notifier.forget), and
  // one that commits while it is answered leaves its counts unsent: either way, the caller learns
  // its token stopped, as a wait does (ADR 0008).
  const counted = { news: { unread: 1, other: 0 }, replaced: false };
  const forgotten = { news: null, replaced: false };
  it.each([
    ['rotated', 'counts', (agent: Agent) => agent.rotateToken(tokenHashOf('rotated')), counted],
    ['removed', 'counts', (agent: Agent) => agent.remove(), counted],
    [
      'rotated',
      'no count, as a forget ends it',
      (agent: Agent) => agent.rotateToken(tokenHashOf('rotated')),
      forgotten,
    ],
    ['removed', 'no count, as a forget ends it', (agent: Agent) => agent.remove(), forgotten],
  ] as const)(
    'refuses with token_invalid a request whose agent was %s while it was held, ended with %s',
    async (_change, _end, change, end) => {
      const agentRepository = new InMemoryAgentRepository();
      const requests: NewsRequests = {
        serves: () => true,
        open: async () => {
          const agent = (
            await agentRepository.findByName(AgentName.create('builder'))
          ).getOrThrow();
          change(agent);
          await agentRepository.save(agent);
          return end;
        },
      };
      const useCase = await createUseCase(requests, agentRepository);

      const refusal = useCase.execute(
        { agent: 'builder', token: tokenOf('builder') },
        new AbortController().signal,
      );

      await expect(refusal).rejects.toMatchObject(tokenRefusal);
    },
  );
});
