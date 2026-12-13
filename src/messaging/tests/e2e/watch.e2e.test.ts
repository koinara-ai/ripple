import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import {
  callOperatorApi,
  connectAgent,
  createDataDirectory,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  type StreamingCommand,
  startDaemon,
  startRipple,
} from '@/shared/tests/e2e/daemonProcess';
import { successOf } from './toolCalls';

setDefaultTimeout(e2eTimeoutMs);

type Receipt = Record<string, unknown>;

// Each test has its own daemon, because what the watch prints depends on every message sent.
describe('The operator watching the messages', () => {
  let daemon: RunningDaemon;
  let coordinator: Client;
  let builder: Client;
  const watches: StreamingCommand[] = [];
  const ripple = (...args: string[]) => runRipple(args, operatorEnvironment(daemon));
  const watch = () => {
    const started = startRipple(['watch'], operatorEnvironment(daemon));
    watches.push(started);
    return started;
  };
  const sendFrom = async (client: Client, to: string, body: string): Promise<Receipt> =>
    successOf(await client.callTool({ name: 'send', arguments: { to, kind: 'note', body } }));
  const headerOf = (receipt: Receipt, from: string, to: string) =>
    `${receipt.sent_at}  ${receipt.id}  note  ${from} -> ${to}  conversation ${receipt.id}`;
  const watchingLine = () =>
    `Watching the messages of the Ripple daemon at http://127.0.0.1:${daemon.port}. Stop with Ctrl-C.\n`;
  const noDaemonLine = (directory: string) =>
    `No Ripple daemon is running on ${directory}. Start it with ripple serve, or set RIPPLE_DATA_DIR to its data directory.\n`;

  beforeEach(async () => {
    daemon = await startDaemon();
    coordinator = await connectAgent(
      daemon,
      (await ripple('agent', 'add', 'coordinator')).stdout.trim(),
      'modern',
    );
    builder = await connectAgent(
      daemon,
      (await ripple('agent', 'add', 'builder-1')).stdout.trim(),
      'modern',
    );
    await ripple('agent', 'add', 'builder-2');
  });

  // A test that fails mid-watch must not leave its watch running.
  afterEach(async () => {
    for (const started of watches.splice(0)) {
      started.kill('SIGTERM');
      await started.exited;
    }
    await Promise.all([coordinator.close(), builder.close()]);
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('prints the last ten messages, then each message sent while it runs, and exits 0 on SIGINT', async () => {
    const sent: Receipt[] = [];
    for (let index = 1; index <= 12; index += 1) {
      sent.push(await sendFrom(coordinator, 'builder-1', `Step ${index}.`));
    }
    const watching = watch();
    await watching.waitFor('Stop with Ctrl-C.');

    const between = await sendFrom(builder, 'builder-2', 'Help me\nwith the lexer.');
    await watching.waitFor('with the lexer.');
    watching.kill('SIGINT');

    expect(await watching.exited).toBe(0);
    expect(watching.stdout()).toBe(
      [
        ...sent
          .slice(2)
          .map(
            (receipt, index) =>
              `${headerOf(receipt, 'coordinator', 'builder-1')}\n    Step ${index + 3}.\n\n`,
          ),
        `${headerOf(between, 'builder-1', 'builder-2')}\n    Help me\n    with the lexer.\n\n`,
      ].join(''),
    );
    expect(watching.stderr()).toBe(watchingLine());
  });

  it('prints a send to several agents as one entry for each recipient', async () => {
    const watching = watch();
    await watching.waitFor('Stop with Ctrl-C.');

    const receipts = successOf(
      await coordinator.callTool({
        name: 'send',
        arguments: { to: ['builder-1', 'builder-2'], kind: 'note', body: 'Stand-up at ten.' },
      }),
    );
    await watching.waitFor('coordinator -> builder-2');

    const headers = watching
      .stdout()
      .split('\n')
      .filter((line) => line.includes(' -> '));
    expect(headers).toEqual(
      Object(receipts).receipts.map(
        (receipt: Receipt) => `${headerOf(receipt, 'coordinator', String(receipt.to))}`,
      ),
    );
  });

  it('exits 0 on SIGTERM', async () => {
    const watching = watch();
    await watching.waitFor('Stop with Ctrl-C.');

    watching.kill('SIGTERM');

    expect(await watching.exited).toBe(0);
    expect(watching.stderr()).toBe(watchingLine());
  });

  it('exits 3 when no daemon runs', async () => {
    const empty = await createDataDirectory();

    const watched = await runRipple(['watch'], {
      RIPPLE_DATA_DIR: empty,
      RIPPLE_PORT: String(daemon.port),
    });

    await removeDataDirectory(empty);
    expect(watched).toEqual({ stdout: '', stderr: noDaemonLine(empty), exitCode: 3 });
  });

  it('exits 3 when the daemon stops while it watches', async () => {
    const watching = watch();
    await watching.waitFor('Stop with Ctrl-C.');

    await daemon.stop();

    expect(await watching.exited).toBe(3);
    // The daemon stops listening before it removes its token, so a poll in that gap finds it
    // unreachable rather than gone: either line ends the watch with exit 3.
    expect([
      `${watchingLine()}${noDaemonLine(daemon.dataDirectory)}`,
      `${watchingLine()}Cannot reach the Ripple daemon at http://127.0.0.1:${daemon.port}. Start it with ripple serve.\n`,
    ]).toContain(watching.stderr());
  });

  it('exits 0 without a word once the reader of its output has gone', async () => {
    await sendFrom(coordinator, 'builder-1', 'Build the parser.');
    const watching = watch();
    await watching.waitFor('Build the parser.');

    await watching.closeStdout();
    await sendFrom(coordinator, 'builder-1', 'Then the lexer.');

    expect(await watching.exited).toBe(0);
    expect(watching.stderr()).toBe(watchingLine());
  });

  it('leaves every message it printed, and that inspect conversation printed, unread', async () => {
    const before = await sendFrom(coordinator, 'builder-1', 'Build the parser.');
    const watching = watch();
    await watching.waitFor('Stop with Ctrl-C.');
    const during = await sendFrom(builder, 'builder-2', 'Help me.');
    await watching.waitFor('Help me.');
    watching.kill('SIGINT');
    await watching.exited;

    const inspected = await ripple('inspect', 'conversation', String(before.id));
    const states = await Promise.all(
      [before, during].map(
        async ({ id }) =>
          Object(await callOperatorApi(daemon, 'GET', `/operator/messages/${id}`)).body,
      ),
    );

    expect(inspected.stdout).toContain('Build the parser.');
    expect(states.map(({ message }) => message.state)).toEqual(['unread', 'unread']);
  });

  it('refuses an operand with a usage error', async () => {
    const extra = await ripple('watch', 'extra');

    expect(extra).toEqual({ stdout: '', stderr: 'usage: ripple watch\n', exitCode: 2 });
  });
});
