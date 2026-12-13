import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { claudeCodeWake } from '@/wake/infrastructure/adapters/claude-code/claudeCodeWake';
import { herdrWake } from '@/wake/infrastructure/adapters/herdr/herdrWake';
import { openCodeWake } from '@/wake/infrastructure/adapters/opencode/openCodeWake';
import {
  type ScriptedClaudeCodeInbox,
  startScriptedClaudeCodeInbox,
} from '@/wake/tests/fakes/ScriptedClaudeCodeInbox';
import {
  type HerdrRequest,
  type ScriptedHerdr,
  startScriptedHerdr,
} from '@/wake/tests/fakes/ScriptedHerdr';
import {
  answeringAs,
  promptsOf,
  type ScriptedOpenCode,
  startScriptedOpenCode,
  writeServiceFile,
} from '@/wake/tests/fakes/ScriptedOpenCode';

const builder = AgentName.create('builder');
const twoUnread = async () => ({ unread: 2, other: 0 });
const pointer = '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>';

let herdr: ScriptedHerdr | undefined;
let inbox: ScriptedClaudeCodeInbox | undefined;
let openCode: ScriptedOpenCode | undefined;
let stateHome: string | undefined;
afterEach(async () => {
  herdr?.stop();
  inbox?.stop();
  openCode?.stop();
  herdr = undefined;
  inbox = undefined;
  openCode = undefined;
  if (stateHome) {
    await rm(stateHome, { recursive: true, force: true });
  }
  stateHome = undefined;
});

// OpenCode's kind, bound in a daemon whose XDG_STATE_HOME holds the scripted service's file.
// The kind reads its variables when it is bound; each is restored as it was, deleted when it was
// unset, since assigning undefined would set the text "undefined".
const boundOverOpenCode = async (
  scripted: ScriptedOpenCode,
  countNews = twoUnread,
  variables: Record<string, string> = {},
) => {
  stateHome ??= await mkdtemp(join(tmpdir(), 'ripple-opencode-'));
  await writeServiceFile(stateHome, { url: scripted.url, pid: process.pid, password: 'pw' });
  const set = { ...variables, XDG_STATE_HOME: stateHome };
  const saved = Object.fromEntries(Object.keys(set).map((name) => [name, process.env[name]]));
  Object.assign(process.env, set);
  try {
    return openCodeWake.bind(countNews);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
};

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

const idleHerdr = () =>
  startScriptedHerdr(({ method }: HerdrRequest) =>
    method === 'pane.get'
      ? { result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: 'idle' } } }
      : { result: { type: 'ok' } },
  );

const prompts = (scripted: ScriptedHerdr) =>
  scripted.requests.filter(({ method }) => method === 'agent.prompt');

describe('Each wake kind, bound', () => {
  it('Herdr types the counted pointer into the pane its requests report', async () => {
    herdr = idleHerdr();
    const path = herdrWake.bind(twoUnread);
    path.recordHint(
      'builder',
      new Headers({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Herdr-Socket': herdr.path }),
    );

    path.notify(builder);
    const scripted = herdr;
    await settle(() => prompts(scripted).length === 1);
    path.close();

    expect(prompts(scripted).map(({ params }) => params)).toEqual([
      { target: 'w1:p2', text: pointer },
    ]);
  });

  it('Herdr reaches nothing once closed', async () => {
    herdr = idleHerdr();
    const path = herdrWake.bind(twoUnread);
    path.recordHint(
      'builder',
      new Headers({ 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Herdr-Socket': herdr.path }),
    );

    path.close();
    path.notify(builder);
    await Bun.sleep(50);

    expect(herdr.connectionsOpened()).toBe(0);
  });

  it('Claude Code posts the counted pointer to the inbox socket its requests report', async () => {
    inbox = await startScriptedClaudeCodeInbox();
    const path = claudeCodeWake.bind(twoUnread);
    path.recordHint('builder', new Headers({ 'Ripple-Claude-Code-Socket': inbox.path }));

    path.notify(builder);
    const scripted = inbox;
    await settle(() => scripted.posts.length === 1);
    path.close();

    expect(scripted.posts.map((line) => JSON.parse(line).message.content)).toEqual([pointer]);
  });

  it('OpenCode queues the counted pointer in the session its tool calls report', async () => {
    const scripted = startScriptedOpenCode(answeringAs(process.pid));
    openCode = scripted;
    const path = await boundOverOpenCode(scripted);
    path.recordToolCall('builder', { 'ai.opencode/sessionID': 'ses_builder' });

    path.notify(builder);
    await settle(() => promptsOf(scripted.requests).length === 1);
    path.close();

    expect(promptsOf(scripted.requests)).toEqual([
      { path: '/api/session/ses_builder/prompt', body: { text: pointer, delivery: 'queue' } },
    ]);
  });

  it('OpenCode reaches nothing once closed', async () => {
    const scripted = startScriptedOpenCode(answeringAs(process.pid));
    openCode = scripted;
    const path = await boundOverOpenCode(scripted);
    path.recordToolCall('builder', { 'ai.opencode/sessionID': 'ses_builder' });

    path.close();
    path.notify(builder);
    // The barrier: an open route to the same service, whose prompt must follow any of the first's.
    const open = await boundOverOpenCode(scripted);
    open.recordToolCall('reviewer', { 'ai.opencode/sessionID': 'ses_reviewer' });
    open.notify(AgentName.create('reviewer'));
    await settle(() => promptsOf(scripted.requests).length === 1);
    open.close();

    expect(promptsOf(scripted.requests).map((prompt) => prompt.path)).toEqual([
      '/api/session/ses_reviewer/prompt',
    ]);
    expect(scripted.requests.some((request) => request.path.includes('ses_builder'))).toBe(false);
  });

  it('OpenCode says why it posted nothing on stderr when bound with RIPPLE_DEBUG set', async () => {
    const scripted = startScriptedOpenCode(answeringAs(process.pid));
    openCode = scripted;
    const stderr = spyOn(console, 'error').mockImplementation(() => {});
    const path = await boundOverOpenCode(scripted, async () => ({ unread: 0, other: 0 }), {
      RIPPLE_DEBUG: '1',
    });
    path.recordToolCall('builder', { 'ai.opencode/sessionID': 'ses_builder' });

    path.notify(builder);
    await settle(() => stderr.mock.calls.length > 0);
    path.close();
    const written = [...stderr.mock.calls];
    stderr.mockRestore();

    expect(written).toEqual([['opencode wake for builder skipped: no unread news']]);
  });

  it('Claude Code reaches nothing once closed', async () => {
    inbox = await startScriptedClaudeCodeInbox();
    const path = claudeCodeWake.bind(twoUnread);
    path.recordHint('builder', new Headers({ 'Ripple-Claude-Code-Socket': inbox.path }));

    path.close();
    path.notify(builder);
    await Bun.sleep(50);

    expect(inbox.connections()).toBe(0);
  });
});
