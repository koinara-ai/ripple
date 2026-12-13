import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { FetchOpenCodeClient } from '@/wake/infrastructure/adapters/opencode/FetchOpenCodeClient';
import { OpenCodeHints } from '@/wake/infrastructure/adapters/opencode/OpenCodeHints';
import { OpenCodeNotifier } from '@/wake/infrastructure/adapters/opencode/OpenCodeNotifier';
import {
  answeringAs,
  promptsOf,
  type ScriptedOpenCode,
  startScriptedOpenCode,
  turnEnd,
  writeServiceFile,
} from '@/wake/tests/fakes/ScriptedOpenCode';

const builder = AgentName.create('builder');
const pointer = '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>';

let openCode: ScriptedOpenCode | undefined;
let stateHome: string | undefined;
afterEach(async () => {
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

// The notifier over the real HTTP client and a scripted service whose running sessions the test
// changes, with the builder's session reported by a tool call.
const notifierOver = async (running: Set<string>) => {
  const scripted = startScriptedOpenCode(answeringAs(process.pid, running));
  openCode = scripted;
  stateHome = await mkdtemp(join(tmpdir(), 'ripple-opencode-'));
  const file = await writeServiceFile(stateHome, {
    url: scripted.url,
    pid: process.pid,
    password: 'pw',
  });
  const hints = new OpenCodeHints();
  hints.record('builder', { 'ai.opencode/sessionID': 'ses_builder' });
  const lines: string[] = [];
  const notifier = new OpenCodeNotifier(
    hints,
    new FetchOpenCodeClient(file),
    async () => ({ unread: 1, other: 0 }),
    {
      log: (line) => {
        lines.push(line);
      },
    },
  );
  return { scripted, notifier, lines };
};

describe('The OpenCode notifier over its HTTP client', () => {
  it('wakes a running session at the end of its turn, once', async () => {
    const running = new Set(['ses_builder']);
    const { scripted, notifier, lines } = await notifierOver(running);
    await notifier.deliver(builder);
    await settle(() => scripted.openStreams() === 1);
    const promptsWhileRunning = promptsOf(scripted.requests).length;

    running.clear();
    scripted.push(turnEnd('ses_builder'));
    await settle(() => promptsOf(scripted.requests).length === 1);
    await settle(() => scripted.openStreams() === 0);
    notifier.close();

    expect(promptsWhileRunning).toBe(0);
    expect(promptsOf(scripted.requests)).toEqual([
      { path: '/api/session/ses_builder/prompt', body: { text: pointer, delivery: 'queue' } },
    ]);
    expect(scripted.openStreams()).toBe(0);
    expect(lines).toEqual([]);
  });

  it('logs a refused stream once and leaves no connection open', async () => {
    const running = new Set(['ses_builder']);
    const scripted = startScriptedOpenCode(answeringAs(process.pid, running), { eventStatus: 401 });
    openCode = scripted;
    stateHome = await mkdtemp(join(tmpdir(), 'ripple-opencode-'));
    const file = await writeServiceFile(stateHome, {
      url: scripted.url,
      pid: process.pid,
      password: 'pw',
    });
    const hints = new OpenCodeHints();
    hints.record('builder', { 'ai.opencode/sessionID': 'ses_builder' });
    const lines: string[] = [];
    const delays: number[] = [];
    const notifier = new OpenCodeNotifier(
      hints,
      new FetchOpenCodeClient(file),
      async () => ({ unread: 1, other: 0 }),
      {
        log: (line) => {
          lines.push(line);
        },
        schedule: (step, waitMs) => {
          delays.push(waitMs);
          const timer = setTimeout(step, 0);
          return () => clearTimeout(timer);
        },
      },
    );

    await notifier.deliver(builder);
    await settle(
      () => scripted.requests.filter((request) => request.path === '/api/event').length >= 3,
    );
    notifier.close();
    await settle(() => scripted.pendingRequests() === 0);

    expect(lines).toEqual(['opencode wake for builder failed: opencode GET /api/event: HTTP 401']);
    expect(scripted.pendingRequests()).toBe(0);
    expect(delays.slice(0, 2)).toEqual([1000, 2000]);
  });

  it('opens the stream again a second after it ends, on its own timer', async () => {
    const running = new Set(['ses_builder']);
    const { scripted, notifier, lines } = await notifierOver(running);
    await notifier.deliver(builder);
    await settle(() => scripted.openStreams() === 1);

    scripted.endStreams();
    for (let attempt = 0; attempt < 60 && scripted.streamsOpened() < 2; attempt++) {
      await Bun.sleep(25);
    }
    notifier.close();

    expect(scripted.streamsOpened()).toBe(2);
    expect(lines).toEqual([
      'opencode wake for builder failed: opencode GET /api/event: the stream closed',
    ]);
  });
});
