// Writes the store fixture of one release with that release's own binary (issue #502):
//   bun src/shared/tests/fixtures/stores/writeStore.ts <ripple binary> <free port> <empty folder>
// then copy <folder>/data/ripple.db to v<release>/ripple.db here. Run it outside the repo: it
// serves on the port until it is done, and keeps no token, which the store holds only as hashes.
// Every fixture holds the same story, as far as its release goes: messages in each state, an
// answered, a pending and an abandoned question, a reply chain, a group send (0.3.0), contacts,
// and a held, released, rejected and refused message (0.7.0).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'bun';

const [binary = '', port = '', folder = ''] = process.argv.slice(2);
const data = join(folder, 'data');
mkdirSync(folder, { recursive: true });
const help = spawnSync([binary, '--help']).stdout.toString();
const hooks = help.includes('hold list');
const env = { ...process.env, RIPPLE_PORT: port, RIPPLE_DATA_DIR: data };
const config = join(folder, 'ripple.toml');
writeFileSync(
  config,
  `version = 1

[[hook]]
name = "outside"
on = "send"
to = "partner-*"
decide = "refuse"
reason = "No messages leave the team."

[[hook]]
name = "review"
on = "deliver"
from = "builder-*"
kind = "result"
decide = "hold"
reason = "A lead checks results first."
`,
);
const serve = spawn([binary, 'serve', ...(hooks ? ['--config', config] : [])], {
  env,
  stdout: 'inherit',
  stderr: 'inherit',
});
await Bun.sleep(1500);

const cli = (...args: string[]): string => {
  const run = spawnSync([binary, ...args], { env });
  if (run.exitCode !== 0) {
    throw new Error(`ripple ${args.join(' ')}: ${run.stderr} ${run.stdout}`);
  }
  return run.stdout.toString();
};
const add = (name: string): string => cli('agent', 'add', name).split('\n')[0] ?? '';

let requests = 0;
const call = async (token: string, name: string, args: object): Promise<{ id: string }> => {
  requests += 1;
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    proxy: false,
    keepalive: false,
    verbose: false,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: requests,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const text = await response.text();
  const line = text.split('\n').find((each) => each.startsWith('data: ')) ?? text;
  const { result } = JSON.parse(line.replace(/^data: /, ''));
  if (result.isError) {
    throw new Error(`${name}: ${result.content[0].text}`);
  }
  return result.structuredContent ?? JSON.parse(result.content[0].text);
};

try {
  const coordinator = add('coordinator');
  const builder = add('builder-1');
  add('builder-2');
  add('gone-1');
  const note = (body: string) => ({ to: 'builder-1', kind: 'note', body });
  await call(coordinator, 'send', { ...note('Unread note.'), idempotency_key: 'unread-1' });
  const read = await call(coordinator, 'send', note('Read note.'));
  const acknowledged = await call(coordinator, 'send', note('Acknowledged note.'));
  await call(builder, 'read', { ids: [read.id, acknowledged.id] });
  await call(builder, 'acknowledge', { ids: [acknowledged.id] });
  const question = await call(coordinator, 'send', {
    to: 'builder-1',
    kind: 'question',
    body: 'Answered question?',
  });
  const answer = await call(builder, 'reply', {
    message: question.id,
    kind: 'answer',
    body: 'The answer.',
  });
  await call(coordinator, 'reply', {
    message: answer.id,
    kind: 'result',
    body: 'Result in the thread.',
  });
  await call(coordinator, 'send', { to: 'builder-2', kind: 'question', body: 'Pending question?' });
  await call(builder, 'send', { to: 'gone-1', kind: 'question', body: 'Abandoned question?' });
  cli('agent', 'remove', 'gone-1');
  // Before 0.3.0, `to` is one name only.
  await call(coordinator, 'send', {
    to: ['builder-1', 'builder-2'],
    kind: 'note',
    body: 'Group note.',
    idempotency_key: 'group-1',
  }).catch(() => 'no group send before 0.3.0');
  if (hooks) {
    add('partner-1');
    const result = (body: string) => ({ to: 'coordinator', kind: 'result', body });
    await call(builder, 'send', result('Held result.'));
    const released = await call(builder, 'send', result('Released result.'));
    const rejected = await call(builder, 'send', result('Rejected result.'));
    cli('hold', 'release', released.id);
    cli('hold', 'reject', rejected.id);
    await call(builder, 'send', { to: 'partner-1', kind: 'note', body: 'Refused note.' }).catch(
      () => 'refused, as the outside hook says',
    );
    cli('agent', 'contacts', 'set', 'builder-2', 'partner-1');
  }
} finally {
  serve.kill('SIGTERM');
  await serve.exited;
}
