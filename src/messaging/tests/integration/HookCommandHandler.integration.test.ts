import { describe, expect, it } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HookTable } from '@/messaging/domain/value-objects/HookSet';
import { HookCommandHandler } from '@/messaging/infrastructure/cli/HookCommandHandler';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { startInProcessDaemon, version } from '@/shared/tests/integration/inProcessDaemon';

// `ripple hook list` against a daemon that runs the hooks given, through GET /operator/hooks.
const listWith = async (tables: HookTable[]) => {
  const daemon = await startInProcessDaemon(undefined, undefined, hookSetOf(tables));
  try {
    return await new HookCommandHandler(
      new DaemonClient(daemon.dataDirectory, daemon.port, version),
    ).list();
  } finally {
    await daemon.stop();
  }
};

describe('The command that lists the hooks', () => {
  it('lists the default loop-guard with its rate', async () => {
    const listed = await listWith([]);

    expect(listed).toEqual({
      stdout: [
        'NAME        ON       FROM  TO  KIND  ACTION              TELL SENDER  DEFAULT  REASON',
        'loop-guard  deliver  *     *   *     hold at 60 in 600s  yes          yes      These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.',
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('lists the send chain, then the deliver chain, a replaced default as no default', async () => {
    const listed = await listWith([
      {
        name: 'review',
        on: 'deliver',
        kind: 'result',
        decide: 'hold',
        reason: 'Check it.',
        tell_sender: true,
      },
      {
        name: 'loop-guard',
        on: 'deliver',
        decide: 'hold',
        reason: 'Loop.',
        rate: { messages: 3, seconds: 60 },
      },
      {
        name: 'outside',
        on: 'send',
        from: 'lead',
        to: 'external-*',
        decide: 'refuse',
        reason: 'No.',
      },
      { name: 'trusted', on: 'send', from: 'lead', decide: 'accept', tell_sender: false },
    ]);

    expect(listed).toEqual({
      stdout: [
        'NAME        ON       FROM  TO          KIND    ACTION            TELL SENDER  DEFAULT  REASON',
        'outside     send     lead  external-*  *       refuse            yes          no       No.',
        'trusted     send     lead  *           *       accept            no           no',
        'review      deliver  *     *           result  hold              yes          no       Check it.',
        'loop-guard  deliver  *     *           *       hold at 3 in 60s  yes          no       Loop.',
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('lists a command hook with what it runs, its timeout and its on_failure', async () => {
    const listed = await listWith([
      { name: 'loop-guard', off: true },
      {
        name: 'scan',
        on: 'send',
        run: ['/bin/scan', '--strict'],
        timeout_ms: 800,
        on_failure: 'open',
      },
    ]);

    expect(listed).toEqual({
      stdout: [
        'NAME  ON    FROM  TO  KIND  ACTION                                 TELL SENDER  DEFAULT  REASON',
        'scan  send  *     *   *     run /bin/scan --strict (800 ms, open)  yes          no',
        '',
      ].join('\n'),
      stderr: '',
    });
  });

  it('lists an audit hook after the deliver hooks, with its run and timeout alone', async () => {
    const listed = await listWith([
      { name: 'audit', on: 'sent', run: ['/bin/log'], timeout_ms: 800 },
      { name: 'scan', on: 'deliver', decide: 'hold', reason: 'Check it.' },
    ]);

    expect(listed.stdout.split('\n').slice(1, 4)).toEqual([
      'loop-guard  deliver  *     *   *     hold at 60 in 600s     yes          yes      These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.',
      'scan        deliver  *     *   *     hold                   no           no       Check it.',
      'audit       sent     *     *   *     run /bin/log (800 ms)  no           no',
    ]);
  });

  it('lists a run with its control and bidi characters escaped', async () => {
    const listed = await listWith([
      { name: 'loop-guard', off: true },
      { name: 'scan', on: 'send', run: ['/bin/scan', '--mark=\u001b[2J‮', 'a\nb'] },
    ]);

    expect(listed.stdout).toContain(
      'run /bin/scan --mark=\\u001b[2J\\u202e a\\u000ab (5000 ms, closed)',
    );
  });

  it('says on stderr that no hook is loaded once loop-guard is off', async () => {
    const listed = await listWith([{ name: 'loop-guard', off: true }]);

    expect(listed).toEqual({
      stdout: '',
      stderr: 'No hooks are loaded.\n',
    });
  });
});

// GET /operator/hooks is a wire boundary: the CLI is another process. Over the socketless fetch,
// so no request opens a connection (#412).
describe('The hooks route', () => {
  const answerTo = async (
    tables: HookTable[],
    token: (operator: string, agent: string) => string,
  ) => {
    const daemon = await startInProcessDaemon(undefined, undefined, hookSetOf(tables));
    try {
      const operator = OperatorToken.parseFile(
        await readFile(join(daemon.dataDirectory, 'operator.token'), 'utf8'),
      ).token;
      const agent = await daemon.addAgent('lead');
      const response = await daemon.fetch(`http://127.0.0.1:${daemon.port}/operator/hooks`, {
        headers: { authorization: `Bearer ${token(operator, agent)}`, 'ripple-version': version },
      });
      return { status: response.status, body: await response.text() };
    } finally {
      await daemon.stop();
    }
  };

  it('answers every key the operator API names, in chain order', async () => {
    const answer = await answerTo(
      [
        {
          name: 'outside',
          on: 'send',
          from: 'lead',
          to: 'external-*',
          kind: 'note',
          decide: 'refuse',
          reason: 'No.',
          rate: { messages: 3, seconds: 60 },
          tell_sender: false,
        },
        { name: 'scan', on: 'send', run: ['/bin/scan'], timeout_ms: 800, on_failure: 'open' },
      ],
      (operator) => operator,
    );

    expect(answer).toEqual({
      status: 200,
      body: JSON.stringify({
        hooks: [
          {
            name: 'outside',
            on: 'send',
            from: 'lead',
            to: 'external-*',
            kind: 'note',
            decide: 'refuse',
            reason: 'No.',
            rate: { messages: 3, seconds: 60 },
            tell_sender: false,
            default: false,
          },
          {
            name: 'scan',
            on: 'send',
            run: ['/bin/scan'],
            timeout_ms: 800,
            on_failure: 'open',
            tell_sender: true,
            default: false,
          },
          {
            name: 'loop-guard',
            on: 'deliver',
            decide: 'hold',
            reason:
              'These two agents exchanged 60 messages in 10 minutes. Check for a loop, then release or reject.',
            rate: { messages: 60, seconds: 600 },
            tell_sender: true,
            default: true,
          },
        ],
      }),
    });
  });

  it("refuses an agent's token", async () => {
    const answer = await answerTo([], (_operator, agent) => agent);

    expect(answer.status).toBe(401);
    expect(JSON.parse(answer.body)).toMatchObject({ error: { code: 'token_invalid' } });
  });
});
