import { afterEach, describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { claudeCodeWake } from '@/wake/infrastructure/adapters/claude-code/claudeCodeWake';
import { herdrWake } from '@/wake/infrastructure/adapters/herdr/herdrWake';
import {
  type ScriptedClaudeCodeInbox,
  startScriptedClaudeCodeInbox,
} from '@/wake/tests/fakes/ScriptedClaudeCodeInbox';
import {
  type HerdrRequest,
  type ScriptedHerdr,
  startScriptedHerdr,
} from '@/wake/tests/fakes/ScriptedHerdr';

const builder = AgentName.create('builder');
const twoUnread = async () => ({ unread: 2, other: 0 });
const pointer = '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>';

let herdr: ScriptedHerdr | undefined;
let inbox: ScriptedClaudeCodeInbox | undefined;
afterEach(() => {
  herdr?.stop();
  inbox?.stop();
  herdr = undefined;
  inbox = undefined;
});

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

    path.notifier.notify(builder);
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
    path.notifier.notify(builder);
    await Bun.sleep(50);

    expect(herdr.connectionsOpened()).toBe(0);
  });

  it('Claude Code posts the counted pointer to the inbox socket its requests report', async () => {
    inbox = await startScriptedClaudeCodeInbox();
    const path = claudeCodeWake.bind(twoUnread);
    path.recordHint('builder', new Headers({ 'Ripple-Claude-Code-Socket': inbox.path }));

    path.notifier.notify(builder);
    const scripted = inbox;
    await settle(() => scripted.posts.length === 1);
    path.close();

    expect(scripted.posts.map((line) => JSON.parse(line).message.content)).toEqual([pointer]);
  });

  it('Claude Code reaches nothing once closed', async () => {
    inbox = await startScriptedClaudeCodeInbox();
    const path = claudeCodeWake.bind(twoUnread);
    path.recordHint('builder', new Headers({ 'Ripple-Claude-Code-Socket': inbox.path }));

    path.close();
    path.notifier.notify(builder);
    await Bun.sleep(50);

    expect(inbox.connections()).toBe(0);
  });
});
