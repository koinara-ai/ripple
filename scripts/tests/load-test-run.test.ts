import { describe, expect, it } from 'bun:test';
import { describeSession } from '../load-test/harness-transcripts';
import { checkStoreVersion } from '../load-test/history';
import { defaultBinary, defaultOut, runLabel } from '../load-test/options';
import { agentsOfSilentProcesses, randomPeers } from '../load-test/plans';
import { countDescriptors, LoadClock, parseProcessLine } from '../load-test/resources';
import { countEras } from '../load-test/results';
import { serveCommand } from '../load-test/serve-command';
import { sendAfterLimit, splitBurstToKilled, tokenTargets } from '../load-test/wait-storm-analysis';

describe('A load run', () => {
  it('counts the agents of each protocol era once, though a replaced process gave two plans', () => {
    const plans = [
      { name: 'agent-1', era: 'modern' as const },
      { name: 'agent-2', era: 'legacy' as const },
      { name: 'agent-2', era: 'legacy' as const },
      { name: 'agent-3', era: 'legacy' as const },
    ];

    const eras = countEras(plans);

    expect(eras).toEqual({ modern: 1, legacy: 2 });
  });
  it('leaves the agents of a silent process out of the not-delivered count', () => {
    const processes = [
      { agents: ['agent-1', 'agent-2'], reported: true },
      { agents: ['agent-3', 'agent-4'], reported: false },
    ];

    const silent = agentsOfSilentProcesses(processes);

    expect([...silent]).toEqual(['agent-3', 'agent-4']);
  });
  it('picks distinct peers other than the agent itself, at most the number asked', () => {
    const names = Array.from({ length: 30 }, (_, index) => `agent-${index + 1}`);

    const peers = randomPeers(names, 'agent-7', 25);

    expect([peers.length, new Set(peers).size, peers.includes('agent-7')]).toEqual([25, 25, false]);
  });
  it('picks every other agent when there are fewer', () => {
    const names = ['agent-1', 'agent-2', 'agent-3', 'agent-4'];

    const peers = randomPeers(names, 'agent-2', 25);

    expect(new Set(peers)).toEqual(new Set(['agent-1', 'agent-3', 'agent-4']));
  });
  it('ends the load the first time sending stops', () => {
    const clock = new LoadClock(0);
    clock.start(1_000);
    clock.stop(5_000);

    clock.stop(9_000);

    expect(clock.window(12_000)).toEqual({ started: 1_000, ended: 5_000 });
  });
  it('ends the load of a run closed before sending stopped when it closes', () => {
    const clock = new LoadClock(0);
    clock.start(1_000);

    const window = clock.window(4_000);

    expect(window).toEqual({ started: 1_000, ended: 4_000 });
  });
  it('names a run by its scenario, agents and body size', () => {
    const label = runLabel('fan-out', 200, 4_700);

    expect(label).toBe('fan-out-200-agents-4700-chars');
  });
  it('puts results in a folder named after the start, and takes the binary built here', () => {
    const startedAt = new Date('2026-12-11T13:39:22.512Z');

    const defaults = [defaultOut('/checkout', startedAt), defaultBinary('/checkout')];

    expect(defaults).toEqual([
      '/checkout/dist/load-test/2026-12-11T13-39-22',
      '/checkout/dist/ripple',
    ]);
  });
  it('refuses a store of a version it was not written for', () => {
    const versions = [1, 6].map((version) => () => checkStoreVersion(version));

    for (const check of versions) {
      expect(check).toThrow(/--history writes stores of versions 2, 3, 4, 5/);
    }
  });
  it('writes the stores of versions 2 to 5', () => {
    const checks = [2, 3, 4, 5].map((version) => () => checkStoreVersion(version));

    for (const check of checks) {
      expect(check).not.toThrow();
    }
  });
});

describe('The daemon samples', () => {
  it("reads the daemon's memory and CPU time from a ps line", () => {
    const sample = parseProcessLine('  204800   1:02.50\n');

    expect(sample).toEqual({ rssMegabytes: 200, cpuSeconds: 62.5 });
  });
  it('counts the descriptors of an lsof listing, none when it lists none', () => {
    const listing = 'p4242\nfcwd\nftxt\nf0\nf1\nf2\nf17\n';

    const counts = [countDescriptors(listing), countDescriptors('p4242\n'), countDescriptors('')];

    expect(counts).toEqual([4, undefined, undefined]);
  });
});

describe('The wait storm phases', () => {
  it.each([
    ['a tenth of the agents', 300, 30],
    ['a tenth rounded down', 305, 30],
    ['at least one', 5, 1],
    ['at most 50', 2_000, 50],
  ])('rotates and removes %s each', (_, agents, each) => {
    const candidates = Array.from({ length: agents }, (_, index) => `agent-${index + 1}`);

    const targets = tokenTargets(candidates);

    expect([targets.rotated.length, targets.removed.length]).toEqual([each, each]);
    expect(new Set([...targets.rotated, ...targets.removed]).size).toBe(each * 2);
  });
  it('splits the burst to killed agents into found by the reconnected client and taken by dead waits', () => {
    const sent = ['msg_a', 'msg_b', 'msg_c'];

    const split = splitBurstToKilled(sent, new Set(['msg_a', 'msg_c', 'msg_x']));

    expect(split).toEqual({ sent: 3, foundByReconnectedClient: 2, takenByWaitsOfDeadClients: 1 });
  });
  it('calls the send after the listen limit stored only when it stored one message', () => {
    const verdicts = [
      sendAfterLimit({ ids: ['msg_a'], errors: {} }),
      sendAfterLimit({ ids: [], errors: { recipient_unknown: 1 } }),
    ];

    expect(verdicts).toEqual(['stored', 'failed: {"recipient_unknown":1}']);
  });
});

describe('The harness transcripts', () => {
  it('counts the ripple wait calls and the tool errors of both harness transcripts', () => {
    const claudeCode = [
      '{"type":"tool_use","name":"mcp__ripple__wait","input":{}}',
      '{"type":"tool_use","name":"mcp__ripple__send","input":{}}',
      '{"type":"tool_result","is_error":true}',
      '{"type":"tool_use","name":"mcp__ripple__wait","input":{}}',
    ].join('\n');
    const openCode = [
      '{"part":{"tool":"ripple_wait","state":{"status":"completed"}}}',
      '{"part":{"tool":"ripple.wait","state":{"status":"error"}}}',
      '{"part":{"tool":"ripple_reply","state":{"status":"error"}}}',
    ].join('\n');

    const sessions = [claudeCode, openCode].map((transcript) =>
      describeSession({ exitCode: 0, seconds: 1, transcript }),
    );

    expect(sessions).toMatchObject([
      { rippleWaitCalls: 2, toolErrors: 1 },
      { rippleWaitCalls: 2, toolErrors: 2 },
    ]);
  });
});

describe('The daemon command', () => {
  const serve = ['ripple', 'serve', '--port', '0'];

  it('starts the daemon as it is without a limit', () => {
    const command = serveCommand(serve, { softAndHard: undefined, softOnly: undefined });

    expect(command).toEqual(serve);
  });
  it('sets the soft and the hard open-file limit with --fd-limit', () => {
    const command = serveCommand(serve, { softAndHard: 256, softOnly: undefined });

    expect(command).toEqual(['/bin/sh', '-c', 'ulimit -n 256 && exec "$@"', 'sh', ...serve]);
  });
  it('sets the soft open-file limit alone with --fd-soft-limit', () => {
    const command = serveCommand(serve, { softAndHard: undefined, softOnly: 256 });

    expect(command).toEqual(['/bin/sh', '-c', 'ulimit -S -n 256 && exec "$@"', 'sh', ...serve]);
  });
});
