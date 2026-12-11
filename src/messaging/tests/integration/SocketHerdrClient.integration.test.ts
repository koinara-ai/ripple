import { afterEach, describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HerdrHint } from '@/messaging/infrastructure/adapters/herdr/HerdrHints';
import { SocketHerdrClient } from '@/messaging/infrastructure/adapters/herdr/SocketHerdrClient';
import { Maybe } from '@/shared/domain/Maybe';

type Request = { id: string; method: string; params: Record<string, unknown> };

// A scripted Herdr: newline-delimited JSON on a real Unix socket, answering as Herdr's API
// reference describes. Herdr itself is exercised by the real run (ADR 0022).
const startHerdr = (answer: (request: Request) => unknown) => {
  const path = join(tmpdir(), `herdr-${crypto.randomUUID().slice(0, 8)}.sock`);
  const requests: Request[] = [];
  const server = Bun.listen({
    unix: path,
    socket: {
      data(socket, data) {
        for (const line of data
          .toString()
          .split('\n')
          .filter((part) => part !== '')) {
          const request = JSON.parse(line) as Request;
          requests.push(request);
          socket.write(`${JSON.stringify({ id: request.id, ...(answer(request) as object) })}\n`);
        }
      },
    },
  });
  return { path, requests, stop: () => server.stop(true) };
};

let herdr: ReturnType<typeof startHerdr> | undefined;
afterEach(() => herdr?.stop());

const hintIn = (socket: string): HerdrHint => ({ pane: 'w1:p2', socket: Maybe.some(socket) });

describe('The Herdr socket client', () => {
  it("asks Herdr for the pane and returns its agent's status", async () => {
    herdr = startHerdr(() => ({
      result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: 'idle' } },
    }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    const status = await client.status(hintIn(herdr.path));

    expect(status).toBe('idle');
    expect(herdr.requests.map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'pane.get', params: { pane_id: 'w1:p2' } },
    ]);
  });
  it('types the text into the pane with agent.prompt', async () => {
    herdr = startHerdr(() => ({ result: { type: 'agent_prompted' } }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    await client.prompt(hintIn(herdr.path), '<ripple>1 new message for builder.</ripple>');

    expect(herdr.requests.map(({ method, params }) => ({ method, params }))).toEqual([
      {
        method: 'agent.prompt',
        params: { target: 'w1:p2', text: '<ripple>1 new message for builder.</ripple>' },
      },
    ]);
  });
  it('rejects with the code of an error Herdr answers', async () => {
    herdr = startHerdr(() => ({ error: { code: 'agent_blocked', message: 'agent is blocked' } }));
    const client = new SocketHerdrClient('/nowhere/herdr.sock');

    const prompting = client.prompt(hintIn(herdr.path), 'text');

    await expect(prompting).rejects.toThrow('herdr agent.prompt: agent_blocked: agent is blocked');
  });
});
