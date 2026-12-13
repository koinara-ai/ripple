import { describe, expect, it } from 'bun:test';
import { afterStopLines, busyCaseLine, composeOmpReadme } from '../omp-wake-evidence';

const session = {
  user: [{ text: 'Set up.', created: 0 }],
  turnStarts: [0],
  turnEnds: [1000],
  toolEnds: [],
};
const evidence = {
  passed: true,
  timedOut: false,
  startedAt: '2026-12-13T00:00:00.000Z',
  finishedAt: '2026-12-13T00:05:00.000Z',
  commit: 'abc1234',
  versions: { OMP: 'omp/19.4.11' },
  preconditions: { 'a precondition': true },
  checklist: { 'a check': true, 'a failed check': false },
  configuration: 'version = 1\n',
  summaries: [],
  sessions: {
    coordinator: { session, setupPrompt: 'Set up.' },
    builder: { session, setupPrompt: 'Set up.' },
  },
  busyNote: undefined,
  afterStop: ['Nothing left.'],
};

describe('The OMP wake run evidence', () => {
  it('says a run passed, failed or timed out', () => {
    const header = (change: Partial<typeof evidence>) =>
      composeOmpReadme({ ...evidence, ...change }).split('\n')[2];

    expect([
      header({}),
      header({ passed: false }),
      header({ passed: false, timedOut: true }),
    ]).toEqual([
      'Run from 2026-12-13T00:00:00.000Z to 2026-12-13T00:05:00.000Z, at commit `abc1234`. Outcome: **passed**.',
      'Run from 2026-12-13T00:00:00.000Z to 2026-12-13T00:05:00.000Z, at commit `abc1234`. Outcome: **failed**.',
      'Run from 2026-12-13T00:00:00.000Z to 2026-12-13T00:05:00.000Z, at commit `abc1234`. Outcome: **failed** (timed out).',
    ]);
  });

  it('marks each check met or not, and names the setup prompt without quoting it', () => {
    const readme = composeOmpReadme(evidence);

    expect(readme).toContain('- [x] a check\n- [ ] a failed check');
    expect(readme).toContain('  - 1970-01-01T00:00:00.000Z: (the setup prompt)');
    expect(readme).toContain('- `rpc-probe/`:');
  });

  it('says when no busy note went out', () => {
    expect(busyCaseLine(undefined, session)).toStartWith(
      'The script never found the builder working',
    );
  });

  it('says when the busy note was stored, and every terminal end of the builder turns', () => {
    expect(busyCaseLine({ id: 'b', sentAt: 500 }, session)).toBe(
      "Ripple stored the script's note at 1970-01-01T00:00:00.500Z, while the builder worked on a turn its first pointer started, after that turn's first tool call returned. The ends of the builder's turns (terminal `agent_end` frames): 1970-01-01T00:00:01.000Z. The builder's first pointer after the note is above.",
    );
  });

  it('counts what the stop left, or says nothing was left', () => {
    const clean = afterStopLines({ processes: 0, runSecretFiles: 0, homeSecretFiles: 0 });
    const dirty = afterStopLines({ processes: 2, runSecretFiles: 1, homeSecretFiles: 3 });

    expect(clean.map((line) => line.split(' ')[0])).toEqual(['No', 'The', 'No']);
    expect([dirty[0], dirty[1], dirty[2]].map((line) => /\d+/.exec(line ?? '')?.[0])).toEqual([
      '2',
      '1',
      '3',
    ]);
  });
});
