import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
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

setDefaultTimeout(e2eTimeoutMs);

let daemon: RunningDaemon | undefined;
let claude: ScriptedClaudeCodeInbox | undefined;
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
  claude?.stop();
});

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

const startAgents = async (args: string[], socket: string) => {
  daemon = await startDaemon(undefined, { args });
  const running = daemon;
  const register = async (name: string) =>
    (await runRipple(['agent', 'add', name], operatorEnvironment(running))).stdout.trim();
  const coordinator = await connectAgent(running, await register('coordinator'), 'modern');
  await connectAgent(running, await register('builder'), 'modern', {
    'Ripple-Claude-Code-Socket': socket,
  });
  return coordinator;
};

describe('Waking an idle agent through its Claude Code inbox', () => {
  it('posts a pointer to the inbox socket of the agent when news arrives for it', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const coordinator = await startAgents(['--wake', 'claude-code'], claude.path);

    await coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body: 'Build the parser.' },
    });
    await settle(() => claude?.posts.length === 1);

    expect(claude.posts).toEqual([
      '{"type":"user","message":{"role":"user","content":"<ripple>1 new message for builder. Call the ripple wait tool.</ripple>"}}\n',
    ]);
  });
  it('ignores the inbox socket and posts nothing without --wake claude-code', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const coordinator = await startAgents([], claude.path);

    await coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body: 'Build the parser.' },
    });
    await Bun.sleep(1000);

    expect(claude.connections()).toBe(0);
  });
  it('stops at once after posting to an inbox that never reads, and logs no failure', async () => {
    claude = await startScriptedClaudeCodeInbox({ reads: false, closes: false });
    const coordinator = await startAgents(['--wake', 'claude-code'], claude.path);
    const running = daemon as RunningDaemon;
    await coordinator.callTool({
      name: 'send',
      arguments: { to: 'builder', kind: 'note', body: 'Build the parser.' },
    });
    await settle(() => claude?.connections() === 1);
    expect(claude.connections()).toBe(1);

    const exited = await Promise.race([
      running.stop(),
      Bun.sleep(1_000).then(() => 'still running'),
    ]);

    expect(exited).toBe(0);
    expect(running.log()).not.toContain('claude-code wake for builder failed');
  });
});
