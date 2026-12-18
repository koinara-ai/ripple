import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
  version,
} from './inProcessDaemon';

describe('The in-process daemon', () => {
  let daemon: InProcessDaemon;
  const client = () => new DaemonClient(daemon.dataDirectory, daemon.port, version);

  afterEach(async () => {
    await daemon.stop();
  });

  // The real client asks with a budget of three operator requests.
  describe('with a budget', () => {
    beforeEach(async () => {
      daemon = await startInProcessDaemon(undefined, 3);
    });

    it('answers operator requests within its budget, then refuses every one, which ends a loop', async () => {
      const asked = [];
      for (let request = 1; request <= 5; request += 1) {
        asked.push(
          await client()
            .listAgents()
            .then(
              () => 'answered',
              (error: Error) => error.message,
            ),
        );
      }

      expect(asked).toEqual([
        'answered',
        'answered',
        'answered',
        'The in-process daemon refused operator request 4: more than 3, so a request loop never ended.',
        'The in-process daemon refused operator request 5: more than 3, so a request loop never ended.',
      ]);
    });
  });
});

describe('The in-process daemon, through its socketless fetch', () => {
  let daemon: InProcessDaemon;
  const client = () => new DaemonClient(daemon.dataDirectory, daemon.port, version);

  beforeEach(async () => {
    daemon = await startInProcessDaemon();
  });

  afterEach(async () => {
    await daemon.stop();
  });

  it("serves an agent's MCP calls, as the daemon on its socket does", async () => {
    const sender = await connectInProcess(daemon, await client().addAgent('sender'));
    await client().addAgent('reader');

    const sent = await sender.callTool({
      name: 'send',
      arguments: { to: 'reader', kind: 'note', body: 'Hi.' },
    });
    await sender.close();

    expect((await client().listInbox('reader')).map((message) => message.id)).toEqual([
      Object(sent.structuredContent).id,
    ]);
  });
});
