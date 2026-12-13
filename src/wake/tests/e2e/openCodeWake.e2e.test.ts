import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  e2eTimeoutMs,
  type ProtocolEra,
  type RunningDaemon,
  removeDataDirectory,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import {
  answeringAs,
  noAnswer,
  type OpenCodeRequest,
  promptsOf,
  type ScriptedOpenCode,
  startScriptedOpenCode,
  writeServiceFile,
} from '@/wake/tests/fakes/ScriptedOpenCode';

setDefaultTimeout(e2eTimeoutMs);

// Waking through a scripted OpenCode service that the daemon finds through XDG_STATE_HOME.
// Budget per test: at most 12 MCP requests (three agents connect, a few tool calls), and on the
// service's side a handful of short connections per wake and at most one event stream.

// This test process: a live process of this user, as the shared service is.
const pid = process.pid;
const key = 'ai.opencode/sessionID';
const pointer = (agent: string) =>
  `<ripple>1 new message for ${agent}. Call the ripple wait tool.</ripple>`;

let daemon: RunningDaemon | undefined;
let openCode: ScriptedOpenCode | undefined;
let stateHome: string | undefined;
// A daemon that does not stop within 2 s is killed, so a failing stop test leaves nothing running.
afterEach(async () => {
  const running = daemon;
  daemon = undefined;
  if (running && (await Promise.race([running.stop(), Bun.sleep(2_000)])) === undefined) {
    running.kill();
  }
  if (running) {
    await removeDataDirectory(running.dataDirectory);
  }
  openCode?.stop();
  openCode = undefined;
  if (stateHome) {
    await rm(stateHome, { recursive: true, force: true });
  }
  stateHome = undefined;
});

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

// A service, its file under a state folder of the test's own, and a daemon started with it.
const serve = async (
  args: string[],
  answer: (request: OpenCodeRequest) => Response | typeof noAnswer = answeringAs(pid),
) => {
  const scripted = startScriptedOpenCode(answer);
  openCode = scripted;
  stateHome = await mkdtemp(join(tmpdir(), 'ripple-opencode-'));
  await writeServiceFile(stateHome, { url: scripted.url, pid, password: 'pw' });
  daemon = await startDaemon(undefined, { args, environment: { XDG_STATE_HOME: stateHome } });
  return { scripted, running: daemon };
};

const agent = async (running: RunningDaemon, name: string, era: ProtocolEra = 'modern') => {
  const added = await callOperatorApi(running, 'POST', '/operator/agents', { name });
  const { token } = added.body as { token: string };
  return connectAgent(running, token, era);
};

// The tool call through which OpenCode reports the session it makes it for.
const inboxFrom = (client: Client, session: string) =>
  client.callTool({ name: 'inbox', arguments: {}, _meta: { [key]: session } });

const sendNote = (from: Client, to: string) =>
  from.callTool({ name: 'send', arguments: { to, kind: 'note', body: 'Build the parser.' } });

// Three agents, the builder in a session of its own, and a reviewer whose wake, sent after the
// builder's, is the barrier the builder's pointers are counted behind.
const team = async (running: RunningDaemon, era: ProtocolEra = 'modern') => {
  const coordinator = await agent(running, 'coordinator');
  const builder = await agent(running, 'builder', era);
  await inboxFrom(builder, 'ses_builder');
  await inboxFrom(await agent(running, 'reviewer'), 'ses_reviewer');
  return { coordinator, builder };
};

const behindTheBarrier = async (scripted: ScriptedOpenCode, coordinator: Client) => {
  await sendNote(coordinator, 'reviewer');
  await settle(() =>
    promptsOf(scripted.requests).some((prompt) => prompt.path.includes('ses_reviewer')),
  );
  return promptsOf(scripted.requests).filter((prompt) => prompt.path.includes('ses_builder'));
};

describe('Waking an idle agent through OpenCode', () => {
  it.each<[string, ProtocolEra]>([
    ['a 2026-era session', 'modern'],
    ['a 2025-era session', 'legacy'],
  ])('queues one pointer in the session of the agent, from %s', async (_case, era) => {
    const { scripted, running } = await serve(['--wake', 'opencode']);
    const { coordinator } = await team(running, era);

    await sendNote(coordinator, 'builder');
    const builderPrompts = await behindTheBarrier(scripted, coordinator);

    expect(builderPrompts).toEqual([
      {
        path: '/api/session/ses_builder/prompt',
        body: { text: pointer('builder'), delivery: 'queue' },
      },
    ]);
  });
  it('wakes through OpenCode when the configuration file says so', async () => {
    const configuration = join(tmpdir(), `ripple-opencode-${crypto.randomUUID()}.toml`);
    await writeFile(configuration, 'version = 1\n[daemon]\nwake = "opencode"\n');
    try {
      const { scripted, running } = await serve(['--config', configuration]);
      const { coordinator } = await team(running);

      await sendNote(coordinator, 'builder');
      const builderPrompts = await behindTheBarrier(scripted, coordinator);

      expect(builderPrompts.map((prompt) => prompt.path)).toEqual([
        '/api/session/ses_builder/prompt',
      ]);
    } finally {
      await rm(configuration, { force: true });
    }
  });
  it('sends nothing at all to the service without the opencode wake', async () => {
    const { scripted, running } = await serve([]);
    const { coordinator } = await team(running);

    await sendNote(coordinator, 'builder');
    await Bun.sleep(1000);

    expect(scripted.requests).toEqual([]);
    expect(running.log()).not.toContain('opencode wake');
  });
  it('wakes nobody whose latest tool call carried no session', async () => {
    const { scripted, running } = await serve(['--wake', 'opencode']);
    const { coordinator, builder } = await team(running);
    await builder.callTool({ name: 'inbox', arguments: {} });

    await sendNote(coordinator, 'builder');
    const builderPrompts = await behindTheBarrier(scripted, coordinator);

    expect(builderPrompts).toEqual([]);
    expect(running.log()).not.toContain('opencode wake for builder');
  });
  it('stops at once while an agent waits for its turn to end, closing the event stream', async () => {
    const { scripted, running } = await serve(
      ['--wake', 'opencode'],
      answeringAs(pid, new Set(['ses_builder'])),
    );
    const { coordinator } = await team(running);
    await sendNote(coordinator, 'builder');
    await settle(() => scripted.openStreams() === 1);
    expect(scripted.openStreams()).toBe(1);

    const exited = await Promise.race([
      running.stop(),
      Bun.sleep(1_000).then(() => 'still running'),
    ]);
    await settle(() => scripted.openStreams() === 0);

    expect(exited).toBe(0);
    expect(scripted.openStreams()).toBe(0);
    expect(promptsOf(scripted.requests)).toEqual([]);
    expect(running.log()).not.toContain('opencode wake for builder failed');
  });
  it('stops at once while a call to the service has no answer, logging no failure for it', async () => {
    const idle = answeringAs(pid);
    const { scripted, running } = await serve(['--wake', 'opencode'], (request) =>
      request.path === '/api/session/active' ? noAnswer : idle(request),
    );
    const { coordinator } = await team(running);
    await sendNote(coordinator, 'builder');
    await settle(() => scripted.requests.some((request) => request.path === '/api/session/active'));

    const exited = await Promise.race([
      running.stop(),
      Bun.sleep(1_000).then(() => 'still running'),
    ]);

    expect(exited).toBe(0);
    expect(running.log()).not.toContain('opencode wake for builder failed');
  });
});
