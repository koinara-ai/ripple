import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import type { Client } from '@modelcontextprotocol/client';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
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

setDefaultTimeout(e2eTimeoutMs);

// One daemon for the file, waking through Herdr, then Claude Code, then OpenCode. Budget: at most
// 30 MCP requests (seven agents connect, two report an OpenCode session, the coordinator sends six
// times).
let daemon: RunningDaemon;
let herdr: ScriptedHerdr;
let claude: ScriptedClaudeCodeInbox;
let openCode: ScriptedOpenCode;
let stateHome: string;
let coordinator: Client;

const idlePanes = ({ method, params }: HerdrRequest) =>
  method === 'pane.get'
    ? { result: { type: 'pane_info', pane: { pane_id: params.pane_id, agent_status: 'idle' } } }
    : { result: { type: 'agent_prompted' } };

beforeAll(async () => {
  herdr = startScriptedHerdr(idlePanes);
  claude = await startScriptedClaudeCodeInbox();
  openCode = startScriptedOpenCode(answeringAs(process.pid));
  stateHome = await mkdtemp(joinPath(tmpdir(), 'ripple-opencode-'));
  await writeServiceFile(stateHome, { url: openCode.url, pid: process.pid, password: 'pw' });
  daemon = await startDaemon(undefined, {
    args: ['--wake', 'herdr', '--wake', 'claude-code', '--wake', 'opencode'],
    environment: { HERDR_SOCKET_PATH: herdr.path, XDG_STATE_HOME: stateHome },
  });
  const join = async (name: string, headers: Record<string, string>) =>
    connectAgent(
      daemon,
      (await runRipple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim(),
      'modern',
      headers,
    );
  coordinator = await join('coordinator', {});
  await join('builder', { 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Claude-Code-Socket': claude.path });
  await join('reviewer', { 'Ripple-Claude-Code-Socket': claude.path });
  // Barriers: agents that only one route reaches, told after the agent under test.
  await join('tester', { 'Ripple-Claude-Code-Socket': claude.path });
  await join('checker', { 'Ripple-Herdr-Pane': 'w1:p5' });
  // Reported to Herdr by its headers and to OpenCode by its tool call; and one to OpenCode only.
  const opener = await join('opener', { 'Ripple-Herdr-Pane': 'w1:p6' });
  await opener.callTool({
    name: 'inbox',
    arguments: {},
    _meta: { 'ai.opencode/sessionID': 'ses_opener' },
  });
  const lone = await join('lone', {});
  await lone.callTool({
    name: 'inbox',
    arguments: {},
    _meta: { 'ai.opencode/sessionID': 'ses_lone' },
  });
});

afterAll(async () => {
  await daemon.stop();
  await removeDataDirectory(daemon.dataDirectory);
  herdr.stop();
  claude.stop();
  openCode.stop();
  await rm(stateHome, { recursive: true, force: true });
});

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

const sendTo = (to: string) =>
  coordinator.callTool({
    name: 'send',
    arguments: { to, kind: 'note', body: 'Build the parser.' },
  });

// What each route delivered for one agent; the tests run in any order.
const pointerFor = (agent: string) =>
  `<ripple>1 new message for ${agent}. Call the ripple wait tool.</ripple>`;
const promptsFor = (agent: string) =>
  herdr.requests
    .filter(({ method, params }) => method === 'agent.prompt' && params.text === pointerFor(agent))
    .map(({ params }) => params.target);
const postsFor = (agent: string) =>
  claude.posts.filter((line) => JSON.parse(line).message.content === pointerFor(agent));

describe('Waking through Herdr, Claude Code and OpenCode at once', () => {
  it('wakes an agent whose requests report both through Herdr, the first path, once', async () => {
    await sendTo('builder');
    await settle(() => promptsFor('builder').length === 1);
    await sendTo('tester');
    await settle(() => postsFor('tester').length === 1);

    expect(promptsFor('builder')).toEqual(['w1:p2']);
    expect(postsFor('builder')).toEqual([]);
  });

  it('wakes an agent reported to Herdr and to OpenCode through Herdr, the first path, once', async () => {
    await sendTo('opener');
    await settle(() => promptsFor('opener').length === 1);
    await sendTo('lone');
    await settle(() =>
      promptsOf(openCode.requests).some((prompt) => prompt.path.includes('ses_lone')),
    );

    expect(promptsFor('opener')).toEqual(['w1:p6']);
    expect(promptsOf(openCode.requests).map((prompt) => prompt.path)).toEqual([
      '/api/session/ses_lone/prompt',
    ]);
  });

  it('wakes an agent whose requests report only a Claude Code socket through Claude Code', async () => {
    await sendTo('reviewer');
    await sendTo('checker');
    await settle(() => promptsFor('checker').length === 1);

    expect(postsFor('reviewer')).toHaveLength(1);
    expect(promptsFor('reviewer')).toEqual([]);
  });
});
