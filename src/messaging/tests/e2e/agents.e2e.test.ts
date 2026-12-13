import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type ProtocolEra,
  type RunningDaemon,
  removeDataDirectory,
  runRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { version } from '../../../../package.json' with { type: 'json' };

setDefaultTimeout(e2eTimeoutMs);

describe('Registering an agent that then sees itself', () => {
  let daemon: RunningDaemon;
  let token: string;

  beforeAll(async () => {
    daemon = await startDaemon();
    const added = await runRipple(['agent', 'add', 'coordinator'], operatorEnvironment(daemon));
    token = added.stdout.trim();
  });

  afterAll(async () => {
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);
  });

  it('prints the new token alone on stdout and how to use it on stderr', async () => {
    const added = await runRipple(['agent', 'add', 'builder-1'], operatorEnvironment(daemon));

    expect(added.exitCode).toBe(0);
    expect(added.stdout).toMatch(/^rpl_[A-Za-z0-9_-]{43}\n$/);
    expect(added.stderr).toContain(
      "Registered builder-1. Its token is shown only this once: put it in the agent's MCP configuration as the header Authorization: Bearer <token>.",
    );
  });

  for (const era of ['modern', 'legacy'] satisfies ProtocolEra[]) {
    it(`answers agents with the caller, the daemon version and every agent, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, token, era);

      const result = await client.callTool({ name: 'agents', arguments: {} });

      const text = JSON.stringify(result.structuredContent);
      expect(result.content).toEqual([{ type: 'text', text }]);
      expect(JSON.parse(text)).toMatchObject({
        you: 'coordinator',
        version,
        agents: expect.arrayContaining([
          expect.objectContaining({ name: 'coordinator', status: 'active' }),
        ]),
      });
      await client.close();
    });

    it(`announces itself as ripple with its version and points to the skill, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, token, era);

      const [serverVersion, instructions] = [client.getServerVersion(), client.getInstructions()];

      expect(serverVersion).toMatchObject({ name: 'ripple', version });
      expect(instructions).toBe(
        `Ripple ${version}: a shared inbox where agents send each other notes, questions, answers and results.\nLoad the ripple skill before using these tools. If it is missing, ask your operator to run ripple skill install.`,
      );
      await client.close();
    });

    it(`refuses an unknown argument with invalid_argument, in the ${era} protocol era`, async () => {
      const client = await connectAgent(daemon, token, era);

      const result = await client.callTool({ name: 'agents', arguments: { verbose: true } });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      expect(result.content).toEqual([
        {
          type: 'text',
          text: JSON.stringify({
            error: {
              code: 'invalid_argument',
              message: 'Unknown argument "verbose". This tool takes no arguments.',
              argument: 'verbose',
            },
          }),
        },
      ]);
      await client.close();
    });
  }

  it('refuses a name that is already taken, with the daemon message and exit 1', async () => {
    const added = await runRipple(['agent', 'add', 'coordinator'], operatorEnvironment(daemon));

    expect(added.exitCode).toBe(1);
    expect(added.stderr).toBe(
      'The name "coordinator" is taken. Names are never reissued, even after removal: choose another.\n',
    );
  });

  it('refuses an invalid name with the daemon message and exit 1', async () => {
    const added = await runRipple(['agent', 'add', 'Builder'], operatorEnvironment(daemon));

    expect(added.exitCode).toBe(1);
    expect(added.stderr).toContain('"Builder" is not a valid agent name');
  });
});
