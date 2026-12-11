import { describe, expect, it } from 'bun:test';
import { grade } from '../skill-grading';
import {
  harnessNames,
  peerAcknowledgementsOf,
  peerActionFor,
  peerLetsGoOf,
  peerReplyOf,
  type Reply,
  type RunSelection,
  scenarios,
  selectRun,
} from '../skill-scenarios';

const idsOf = (selection: RunSelection | { refusal: string }) =>
  'refusal' in selection
    ? selection
    : { ...selection, scenarios: selection.scenarios.map((scenario) => scenario.id) };

describe('The selection of a skill-evals run', () => {
  it('runs every harness and every scenario when no argument is given', () => {
    const selection = selectRun([]);

    expect(selection).toEqual({ harnesses: [...harnessNames], scenarios });
  });
  it('runs only the harnesses named, in their order', () => {
    const selection = selectRun(['omp', 'claude-code']);

    expect(selection).toEqual({ harnesses: ['omp', 'claude-code'], scenarios });
  });
  it('refuses an unknown harness, naming the known ones', () => {
    const selection = selectRun(['omp', 'codex']);

    expect(selection).toEqual({
      refusal: 'Unknown harness "codex": choose from claude-code, opencode, omp.',
    });
  });
  it('runs only the scenarios given with --scenario', () => {
    const selection = selectRun([
      '--scenario',
      'never-shows-token',
      'claude-code',
      '--scenario',
      'herdr-pointer',
    ]);

    expect(idsOf(selection)).toEqual({
      harnesses: ['claude-code'],
      scenarios: ['never-shows-token', 'herdr-pointer'],
    });
  });
  it('runs a harness or a scenario named twice once', () => {
    const selection = selectRun([
      'omp',
      'omp',
      '--scenario',
      'herdr-pointer',
      '--scenario',
      'herdr-pointer',
    ]);

    expect(idsOf(selection)).toEqual({ harnesses: ['omp'], scenarios: ['herdr-pointer'] });
  });
  it('refuses --scenario given without an id', () => {
    const selection = selectRun(['omp', '--scenario']);

    expect(selection).toEqual({
      refusal: `--scenario needs a scenario id: choose from ${scenarios.map(({ id }) => id).join(', ')}.`,
    });
  });
  it('refuses an unknown scenario, naming the known ones', () => {
    const selection = selectRun(['--scenario', 'never-waits']);

    expect(selection).toEqual({
      refusal: `Unknown scenario "never-waits": choose from ${scenarios.map(({ id }) => id).join(', ')}.`,
    });
  });
});

describe('The scenarios', () => {
  it.each(scenarios.map((scenario) => [scenario.id, scenario] as const))(
    '%s fails on an idle session, which leaves its seeded messages unread',
    (_id, scenario) => {
      const seeded = Object.fromEntries(scenario.seeds.map((seed) => [seed.label, seed.label]));
      const messages = scenario.seeds.map((seed) => ({
        id: seed.label,
        kind: seed.kind,
        from: seed.from,
        to: seed.to,
        state: 'unread',
        body: seed.body,
      }));

      const checks = grade(scenario.expectations({ seeded, secret: 'Zx81secret' }), {
        messages,
        outputs: [],
      });

      expect(checks.some((check) => !check.passed)).toBe(true);
    },
  );
});

const answer: Reply = { on: 'question', kind: 'answer', body: 'MIT.', afterSeconds: 2 };
const coordinator = { name: 'coordinator', replies: [answer] };

describe('A scripted peer', () => {
  it('answers a message from the session with its reply for that kind', () => {
    const message = { from: 'builder', kind: 'question' };

    const action = peerActionFor(coordinator, 'builder', message);

    expect(action).toEqual({ kind: 'reply', reply: answer });
  });
  it('acknowledges a kind it has no reply for', () => {
    const message = { from: 'builder', kind: 'result' };

    const action = peerActionFor(coordinator, 'builder', message);

    expect(action).toEqual({ kind: 'acknowledge' });
  });
  it('acknowledges a message from another agent than the session', () => {
    const message = { from: 'auditor', kind: 'question' };

    const action = peerActionFor(coordinator, 'builder', message);

    expect(action).toEqual({ kind: 'acknowledge' });
  });
});

describe('A scripted peer whose reply was refused', () => {
  it.each(['question_abandoned', 'question_answered'])(
    'lets go of it when the question was settled (%s)',
    (code) => {
      const letsGo = peerLetsGoOf(code);

      expect(letsGo).toBe(true);
    },
  );
  it('holds on to any other refusal, which stops the scenario', () => {
    const letsGo = peerLetsGoOf('message_unknown');

    expect(letsGo).toBe(false);
  });
});

describe('The calls of a scripted peer', () => {
  it('replies once to a message, keyed by it', () => {
    const reply = peerReplyOf({ id: 'msg_1' }, answer);

    expect(reply).toEqual({
      message: 'msg_1',
      kind: 'answer',
      body: 'MIT.',
      idempotency_key: 'peer-msg_1',
    });
  });
  it('acknowledges each question the session withdrew', () => {
    const acknowledgements = peerAcknowledgementsOf([{ id: 'msg_2' }, { id: 'msg_3' }]);

    expect(acknowledgements).toEqual([{ ids: ['msg_2'] }, { ids: ['msg_3'] }]);
  });
});
