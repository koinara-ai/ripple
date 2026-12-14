import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { chmodSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SocketClaudeCodeInbox } from '@/wake/infrastructure/adapters/claude-code/SocketClaudeCodeInbox';
import {
  leaveDeadClaudeCodeInbox,
  type ScriptedClaudeCodeInbox,
  startScriptedClaudeCodeInbox,
} from '@/wake/tests/fakes/ScriptedClaudeCodeInbox';

const always = () => true;

let claude: ScriptedClaudeCodeInbox | undefined;
let dead: Awaited<ReturnType<typeof leaveDeadClaudeCodeInbox>> | undefined;
afterEach(() => {
  claude?.stop();
  dead?.stop();
});

const waitFor = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
    await Bun.sleep(5);
  }
};

describe('The Claude Code inbox socket', () => {
  it('posts the text as one user message line, with no auth line', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const inbox = new SocketClaudeCodeInbox();

    await inbox.post(claude.path, '<ripple>1 new message for builder.</ripple>', always);
    await waitFor(() => claude?.posts.length === 1);

    expect(claude.posts).toEqual([
      '{"type":"user","message":{"role":"user","content":"<ripple>1 new message for builder.</ripple>"}}\n',
    ]);
  });
  // Invariant: nothing is posted to a socket for an agent its route has forgotten, at any await of
  // the post. `wanted` is asked after the socket check, which saves the connect, and in the open,
  // right before the write; each row is the answers the route gives, in that order.
  it.each([
    ['before the socket check', [false], 0, 0],
    ['during the socket check', [false], 0, 0],
    ['during the connect', [true, false], 0, 1],
    ['after the write', [true, true], 1, 1],
  ] as const)(
    'posts only when the agent is forgotten %s if at all after the write',
    async (_when, answers, posted, connections) => {
      claude = await startScriptedClaudeCodeInbox();
      const inbox = new SocketClaudeCodeInbox();
      let asked = 0;
      const wanted = () => answers[Math.min(asked++, answers.length - 1)] ?? false;

      await inbox.post(claude.path, 'Pointer.', wanted);
      // A barrier: a later post that is wanted arrives after any the first one could make.
      await inbox.post(claude.path, 'Later.', always);
      await waitFor(() => claude?.posts.some((post) => post.includes('Later.')) === true);

      // A connection that wrote nothing leaves an empty entry in the scripted inbox.
      expect(
        claude.posts.filter((post) => post !== '').map((post) => JSON.parse(post).message.content),
      ).toEqual(posted === 1 ? ['Pointer.', 'Later.'] : ['Later.']);
      expect(claude.connections()).toBe(connections + 1);
      await waitFor(() => claude?.openConnections() === 0);
      expect(claude.openConnections()).toBe(0);
    },
  );

  it('posts a line larger than the socket buffer whole', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const inbox = new SocketClaudeCodeInbox();
    const text = 'x'.repeat(1024 * 1024);

    await inbox.post(claude.path, text, always);
    await waitFor(() => claude?.posts.length === 1);

    expect(claude.posts[0]).toBe(
      `${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`,
    );
  });
  it('succeeds within its timeout when the inbox takes the line but never closes', async () => {
    claude = await startScriptedClaudeCodeInbox({ closes: false });
    const inbox = new SocketClaudeCodeInbox({ timeoutMs: 1000 });

    await inbox.post(claude.path, 'text', always);
    await waitFor(() => claude?.posts.length === 1);

    expect(claude.posts).toEqual(['{"type":"user","message":{"role":"user","content":"text"}}\n']);
  });
  it('closes its own end after a post, when the inbox keeps its side open', async () => {
    claude = await startScriptedClaudeCodeInbox({ closes: false, probes: true });
    const inbox = new SocketClaudeCodeInbox({ timeoutMs: 1000 });

    await inbox.post(claude.path, 'text', always);
    await waitFor(() => claude?.openConnections() === 0);

    expect(claude.openConnections()).toBe(0);
  });
  it('gives up at its timeout when the inbox never takes the line', async () => {
    claude = await startScriptedClaudeCodeInbox({ reads: false });
    const inbox = new SocketClaudeCodeInbox({ timeoutMs: 100 });

    const posting = inbox.post(claude.path, 'x'.repeat(4 * 1024 * 1024), always);

    await expect(posting).rejects.toThrow('timed out after 100 ms');
  });
  it('fails at once on a socket that nobody listens on any more', async () => {
    dead = await leaveDeadClaudeCodeInbox();
    const inbox = new SocketClaudeCodeInbox({ timeoutMs: 2000 });

    const posting = inbox.post(dead.path, 'text', always);

    await expect(posting).rejects.toThrow('it accepts no connection');
  });
  it('fails when the inbox closes before it took the whole line', async () => {
    claude = await startScriptedClaudeCodeInbox({ drops: true });
    const inbox = new SocketClaudeCodeInbox({ timeoutMs: 2000 });

    const posting = inbox.post(claude.path, 'x'.repeat(4 * 1024 * 1024), always);

    await expect(posting).rejects.toThrow('the inbox closed before it took the line');
  });
  it('drops the connection when it gives up', async () => {
    claude = await startScriptedClaudeCodeInbox({ reads: false, probes: true });
    const inbox = new SocketClaudeCodeInbox({ timeoutMs: 100 });

    await inbox.post(claude.path, 'x'.repeat(4 * 1024 * 1024), always).catch(() => undefined);
    await waitFor(() => claude?.openConnections() === 0);

    expect(claude.openConnections()).toBe(0);
  });
  it('fails a post in flight at once when it closes, and drops its connection', async () => {
    claude = await startScriptedClaudeCodeInbox({ reads: false, probes: true });
    const inbox = new SocketClaudeCodeInbox({ timeoutMs: 5000 });
    const posting = inbox.post(claude.path, 'x'.repeat(4 * 1024 * 1024), always);
    await waitFor(() => claude?.openConnections() === 1);

    inbox.close();

    await expect(posting).rejects.toThrow('the inbox is closed');
    await waitFor(() => claude?.openConnections() === 0);
    expect(claude.openConnections()).toBe(0);
  });
  it('fails a post after it closed at once, and connects to nothing', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const inbox = new SocketClaudeCodeInbox();
    inbox.close();

    const posting = inbox.post(claude.path, 'text', always);

    await expect(posting).rejects.toThrow('the inbox is closed');
    expect(claude.connections()).toBe(0);
  });
  it('fails a post that was checking its socket when it closed, and connects to nothing', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const inbox = new SocketClaudeCodeInbox();

    const posting = inbox.post(claude.path, 'text', always);
    inbox.close();

    await expect(posting).rejects.toThrow('the inbox is closed');
    expect(claude.connections()).toBe(0);
  });
  it('refuses a relative path, and connects to nothing', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const inbox = new SocketClaudeCodeInbox();

    const posting = inbox.post(relative(process.cwd(), claude.path), 'text', always);

    await expect(posting).rejects.toThrow('is not an absolute path');
    expect(claude.connections()).toBe(0);
  });
  it('refuses a symlink to a socket, and connects to nothing', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const link = join(claude.directory, 'link.sock');
    symlinkSync(claude.path, link);
    const inbox = new SocketClaudeCodeInbox();

    const posting = inbox.post(link, 'text', always);

    await expect(posting).rejects.toThrow('is not a socket');
    expect(claude.connections()).toBe(0);
  });
  it('refuses a regular file', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const file = join(claude.directory, 'file.sock');
    writeFileSync(file, '');
    const inbox = new SocketClaudeCodeInbox();

    const posting = inbox.post(file, 'text', always);

    await expect(posting).rejects.toThrow('is not a socket');
  });
  it('refuses a path where nothing is', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const inbox = new SocketClaudeCodeInbox();

    const posting = inbox.post(join(claude.directory, 'gone.sock'), 'text', always);

    await expect(posting).rejects.toThrow('nothing is there');
  });
  it('refuses a socket owned by another user, and connects to nothing', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const inbox = new SocketClaudeCodeInbox({ owner: process.getuid?.() === 0 ? 1 : 0 });

    const posting = inbox.post(claude.path, 'text', always);

    await expect(posting).rejects.toThrow('is not owned by');
    expect(claude.connections()).toBe(0);
  });
  it('passes on a failure to look at the path other than a missing one', async () => {
    claude = await startScriptedClaudeCodeInbox();
    const file = join(claude.directory, 'file');
    writeFileSync(file, '');
    const inbox = new SocketClaudeCodeInbox();

    const posting = inbox.post(join(file, 'inbox.sock'), 'text', always);

    await expect(posting).rejects.toMatchObject({ code: 'ENOTDIR' });
  });
  it('passes on a failure to connect other than a refused connection', async () => {
    claude = await startScriptedClaudeCodeInbox();
    chmodSync(claude.path, 0o000);
    const inbox = new SocketClaudeCodeInbox();

    const posting = inbox.post(claude.path, 'text', always);

    await expect(posting).rejects.toMatchObject({ code: 'EACCES' });
  });
  it('refuses every socket where the system has no user ids, as Windows has none', async () => {
    claude = await startScriptedClaudeCodeInbox();
    spyOn(process, 'getuid').mockReturnValueOnce(undefined as unknown as number);
    const inbox = new SocketClaudeCodeInbox();

    const posting = inbox.post(claude.path, 'text', always);

    await expect(posting).rejects.toThrow('is not owned by user -1');
    expect(claude.connections()).toBe(0);
  });
});
