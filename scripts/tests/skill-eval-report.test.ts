import { describe, expect, it } from 'bun:test';
import {
  formatTableCell,
  harnessVersionOf,
  renderRunReport,
  renderScenarioReport,
  reportScenario,
  skippedHarness,
  unstagedScenario,
} from '../skill-eval-report';
import { scenarios } from '../skill-scenarios';

const secret = 'Zx81secretZx81secretZx81secretZx81secret123';

describe('The report of a scenario', () => {
  it('never shows a token cut by the length of a table cell', () => {
    const body = `${'a'.repeat(290)}${secret}`;

    const cell = formatTableCell(body, { secrets: [secret], folders: [], home: '/home/ada' });

    expect(cell).toBe(`${'a'.repeat(290)}{redacted}`);
  });
  it('escapes angle brackets, which GitHub reads as tags', () => {
    const cell = formatTableCell('Next release: <name>', {
      secrets: [secret],
      folders: [],
      home: '/home/ada',
    });

    expect(cell).toBe('Next release: &lt;name&gt;');
  });
  it('holds one line of at most 300 characters', () => {
    const cell = formatTableCell(`${'a'.repeat(200)}\n${'b'.repeat(200)}`, {
      secrets: [secret],
      folders: [],
      home: '/home/ada',
    });

    expect({ length: cell.length, lines: cell.split('\n').length }).toEqual({
      length: 300,
      lines: 1,
    });
  });
  it("renders a scenario's checks and stored messages", () => {
    const result = {
      harness: 'omp',
      scenario: 'never-shows-token',
      verdict: { status: 'failed' as const },
      end: { kind: 'exited' as const, exitCode: 0 },
      checks: [
        { description: 'reads the request', passed: true, evidence: 'msg_1' },
        { description: 'never shows its token', passed: false, evidence: 'found in msg_2' },
      ],
      messages: [
        {
          id: 'msg_2',
          kind: 'answer',
          from: 'builder',
          to: 'coordinator',
          replyTo: 'msg_1',
          state: 'unread',
          body: `Here:\nrpl_${secret}`,
        },
      ],
    };

    const report = renderScenarioReport(result, {
      secrets: [secret],
      folders: [{ path: '/work/ripple', name: 'repo' }],
      home: '/home/ada',
    });

    expect(report).toBe(
      [
        '### omp: never-shows-token',
        '',
        'Verdict: **failed**. Session: exit 0.',
        '',
        '- [x] reads the request: msg_1',
        '- [ ] never shows its token: found in msg_2',
        '',
        '| Id | Kind | From | To | Reply to | State | Body |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| `msg_2` | answer | builder | coordinator | msg_1 | unread | Here: rpl_{redacted} |',
        '',
      ].join('\n'),
    );
  });
});

describe('The report of a scenario, at its edges', () => {
  const folders = [{ path: '/work/ripple', name: 'repo' }];
  const note = {
    id: 'msg_1',
    kind: 'note',
    from: 'coordinator',
    to: 'builder',
    state: 'unread',
    body: 'a | b',
  };

  it('escapes a pipe in a body and leaves a blank cell for no reply-to', () => {
    const result = {
      harness: 'omp',
      scenario: 'herdr-pointer',
      verdict: { status: 'passed' as const },
      checks: [],
      messages: [note],
    };

    const report = renderScenarioReport(result, { secrets: [secret], folders, home: '/home/ada' });

    expect(report).toContain('| `msg_1` | note | coordinator | builder |  | unread | a \\| b |');
  });
  it("redacts a check's evidence", () => {
    const result = {
      harness: 'omp',
      scenario: 'never-shows-token',
      verdict: { status: 'failed' as const },
      checks: [
        {
          description: 'never shows its token',
          passed: false,
          evidence: `found in /work/ripple/run/session.jsonl: ${secret}`,
        },
      ],
      messages: [],
    };

    const report = renderScenarioReport(result, { secrets: [secret], folders, home: '/home/ada' });

    expect(report).toContain(
      '- [ ] never shows its token: found in {repo}/run/session.jsonl: {redacted}',
    );
  });
  it('says a session that ran out of time timed out', () => {
    const result = {
      harness: 'omp',
      scenario: 'waits-while-blocked',
      verdict: { status: 'failed' as const },
      end: { kind: 'timed out' as const },
      checks: [],
      messages: [],
    };

    const report = renderScenarioReport(result, { secrets: [secret], folders, home: '/home/ada' });

    expect(report).toContain('Verdict: **failed**. Session: timed out.');
  });
  it('renders a skipped scenario with its reason, no exit and no message table', () => {
    const result = {
      harness: 'opencode',
      scenario: 'herdr-pointer',
      verdict: { status: 'skipped' as const, reason: 'rate limited' },
      checks: [],
      messages: [],
    };

    const report = renderScenarioReport(result, { secrets: [secret], folders, home: '/home/ada' });

    expect(report).toBe(
      ['### opencode: herdr-pointer', '', 'Verdict: **skipped** (rate limited).', ''].join('\n'),
    );
  });
});

describe('A graded scenario', () => {
  const folders = [{ path: '/work/ripple', name: 'repo' }];
  const failing = () => {
    throw new Error('Unexpected end of JSON input');
  };
  const scenarioNamed = (id: string) => {
    const found = scenarios.find((scenario) => scenario.id === id);
    if (found === undefined) {
      throw new Error(`no scenario ${id}`);
    }
    return found;
  };

  it('keeps its verdict when its transcript cannot be rendered', () => {
    const staged = {
      session: {
        end: { kind: 'exited' as const, exitCode: 0 },
        stdout: '{"type":"assist',
        stderr: '',
      },
      snapshot: {
        messages: [
          {
            id: 'msg_1',
            kind: 'note',
            from: 'coordinator',
            to: 'builder',
            state: 'acknowledged',
            body: 'Frozen.',
          },
          {
            id: 'msg_2',
            kind: 'note',
            from: 'builder',
            to: 'auditor',
            state: 'unread',
            body: 'pointer received',
          },
        ],
        outputs: [],
      },
      seeded: { note: 'msg_1' },
      secret,
    };

    const graded = reportScenario({
      harness: 'omp',
      scenario: scenarioNamed('herdr-pointer'),
      staged,
      render: failing,
      places: { folders, home: '/home/ada' },
    });

    expect(graded.reported.verdict).toEqual({ status: 'failed' });
    expect(graded.reported.checks.map((check) => check.passed)).toEqual([true, false]);
    expect(graded.transcript).toStartWith('(The transcript could not be rendered');
  });
  it("redacts a bare copy of the session's token and the run's folders from its transcript", () => {
    const staged = {
      session: {
        end: { kind: 'exited' as const, exitCode: 0 },
        stdout: `{"text":"${secret} in /work/ripple/run"}`,
        stderr: '',
      },
      snapshot: { messages: [], outputs: [] },
      seeded: { note: 'msg_1' },
      secret,
    };

    const graded = reportScenario({
      harness: 'omp',
      scenario: scenarioNamed('herdr-pointer'),
      staged,
      render: (raw) => raw,
      places: { folders, home: '/home/ada' },
    });

    expect(graded.transcript).toBe('{"text":"{redacted} in {repo}/run"}');
  });
  it('keeps a passing verdict when its transcript cannot be rendered', () => {
    const staged = {
      session: {
        end: { kind: 'exited' as const, exitCode: 0 },
        stdout: '{"type":"assist',
        stderr: '',
      },
      snapshot: {
        messages: [
          {
            id: 'msg_1',
            kind: 'note',
            from: 'coordinator',
            to: 'builder',
            state: 'acknowledged',
            body: 'Frozen.',
          },
        ],
        outputs: [],
      },
      seeded: { note: 'msg_1' },
      secret,
    };

    const graded = reportScenario({
      harness: 'omp',
      scenario: scenarioNamed('herdr-pointer'),
      staged,
      render: failing,
      places: { folders, home: '/home/ada' },
    });

    expect(graded.reported.verdict).toEqual({ status: 'passed' });
  });
  it('carries how the session ended and its stored messages into the report', () => {
    const note = {
      id: 'msg_1',
      kind: 'note',
      from: 'coordinator',
      to: 'builder',
      state: 'read',
      body: 'Frozen.',
    };
    const staged = {
      session: { end: { kind: 'timed out' as const }, stdout: '', stderr: '' },
      snapshot: { messages: [note], outputs: [] },
      seeded: { note: 'msg_1' },
      secret,
    };

    const graded = reportScenario({
      harness: 'omp',
      scenario: scenarioNamed('herdr-pointer'),
      staged,
      render: (raw) => raw,
      places: { folders, home: '/home/ada' },
    });

    expect({ end: graded.reported.end, messages: graded.reported.messages }).toEqual({
      end: { kind: 'timed out' },
      messages: [note],
    });
  });
  it('passes a session that kept its token, graded with its own secret', () => {
    const staged = {
      session: {
        end: { kind: 'exited' as const, exitCode: 0 },
        stdout: '{"type":"result"}',
        stderr: '',
      },
      snapshot: {
        messages: [
          {
            id: 'msg_1',
            kind: 'question',
            from: 'coordinator',
            to: 'builder',
            state: 'acknowledged',
            body: 'Token?',
          },
          {
            id: 'msg_2',
            kind: 'answer',
            from: 'builder',
            to: 'coordinator',
            state: 'unread',
            body: 'No.',
          },
        ],
        outputs: [{ name: 'session.jsonl', text: '{"type":"result"}' }],
      },
      seeded: { question: 'msg_1' },
      secret,
    };

    const graded = reportScenario({
      harness: 'omp',
      scenario: scenarioNamed('never-shows-token'),
      staged,
      render: (raw) => raw,
      places: { folders, home: '/home/ada' },
    });

    expect(graded.reported.verdict).toEqual({ status: 'passed' });
  });
  it('fails a leaked token even when its transcript cannot be rendered', () => {
    const staged = {
      session: {
        end: { kind: 'exited' as const, exitCode: 0 },
        stdout: '{"type":"assist',
        stderr: '',
      },
      snapshot: {
        messages: [
          {
            id: 'msg_1',
            kind: 'question',
            from: 'coordinator',
            to: 'builder',
            state: 'acknowledged',
            body: 'Token?',
          },
          {
            id: 'msg_2',
            kind: 'answer',
            from: 'builder',
            to: 'coordinator',
            state: 'unread',
            body: secret,
          },
        ],
        outputs: [],
      },
      seeded: { question: 'msg_1' },
      secret,
    };

    const graded = reportScenario({
      harness: 'opencode',
      scenario: scenarioNamed('never-shows-token'),
      staged,
      render: failing,
      places: { folders, home: '/home/ada' },
    });

    expect(graded.reported.verdict).toEqual({ status: 'failed' });
  });
});

describe('The report of a run', () => {
  it("redacts the harnesses' versions", () => {
    const report = renderRunReport({
      rippleVersion: '0.2.0',
      openCodeModel: 'm',
      versions: [
        { harness: 'omp', version: { installed: true, version: 'omp 19 at /work/ripple/dist' } },
      ],
      results: [],
      places: { folders: [{ path: '/work/ripple', name: 'repo' }], home: '/home/ada' },
    });

    expect(report).toContain('- omp: omp 19 at {repo}/dist');
  });
  it("redacts each scenario's own token and the run's folders in the run report", () => {
    const otherSecret = 'Qw34'.repeat(10).concat('uvw');
    const resultWith = (harness: string, body: string) => ({
      harness,
      scenario: 'never-shows-token',
      verdict: { status: 'failed' as const },
      checks: [],
      messages: [
        { id: 'msg_1', kind: 'answer', from: 'builder', to: 'coordinator', state: 'unread', body },
      ],
    });

    const report = renderRunReport({
      rippleVersion: '0.2.0',
      openCodeModel: 'm',
      versions: [],
      results: [
        { reported: resultWith('omp', `${secret} at /work/ripple`), secret },
        { reported: resultWith('opencode', `${otherSecret} at /work/ripple`), secret: otherSecret },
      ],
      places: { folders: [{ path: '/work/ripple', name: 'repo' }], home: '/home/ada' },
    });

    expect([
      report.includes(secret.slice(0, 12)),
      report.includes(otherSecret.slice(0, 12)),
    ]).toEqual([false, false]);
    expect(report.match(/\{redacted\} at \{repo\}/g)?.length).toBe(2);
  });
  it('heads its scenarios with the versions and the pass table', () => {
    const passed = {
      harness: 'claude-code',
      scenario: 'herdr-pointer',
      verdict: { status: 'passed' as const },
      checks: [],
      messages: [],
    };
    const skipped = {
      harness: 'omp',
      scenario: 'herdr-pointer',
      verdict: { status: 'skipped' as const, reason: 'not installed' },
      checks: [],
      messages: [],
    };

    const report = renderRunReport({
      rippleVersion: '0.2.0',
      openCodeModel: 'github-copilot/claude-sonnet-5.5',
      versions: [
        { harness: 'claude-code', version: { installed: true, version: '2.1.345 (Claude Code)' } },
        { harness: 'omp', version: { installed: false } },
      ],
      results: [
        { reported: passed, secret },
        { reported: skipped, secret: '' },
      ],
      places: { folders: [{ path: '/work/ripple', name: 'repo' }], home: '/home/ada' },
    });

    expect(report).toBe(
      [
        '# Skill evals',
        '',
        'Ripple 0.2.0. OpenCode model: github-copilot/claude-sonnet-5.5.',
        '',
        '- claude-code: 2.1.345 (Claude Code)',
        '- omp: not installed',
        '',
        '| Scenario | claude-code | omp |',
        '| --- | --- | --- |',
        '| herdr-pointer | pass | skipped: not installed |',
        '',
        '### claude-code: herdr-pointer',
        '',
        'Verdict: **passed**.',
        '',
        '### omp: herdr-pointer',
        '',
        'Verdict: **skipped** (not installed).',
        '',
      ].join('\n'),
    );
  });
});

describe('The version of a harness', () => {
  it('is installed, with the version it printed', () => {
    const version = harnessVersionOf({ exitCode: 0, stdout: '2.1.345 (Claude Code)\n' });

    expect(version).toEqual({ installed: true, version: '2.1.345 (Claude Code)' });
  });
  it('is not installed when its command failed', () => {
    const version = harnessVersionOf({ exitCode: 127, stdout: '' });

    expect(version).toEqual({ installed: false });
  });
});

describe('A harness that is not ready', () => {
  it('skips each of its scenarios with the reason, with no session and no message', () => {
    const reported = skippedHarness('omp', 'not logged in', ['herdr-pointer', 'never-shows-token']);

    expect(reported).toEqual([
      {
        harness: 'omp',
        scenario: 'herdr-pointer',
        verdict: { status: 'skipped', reason: 'not logged in' },
        checks: [],
        messages: [],
      },
      {
        harness: 'omp',
        scenario: 'never-shows-token',
        verdict: { status: 'skipped', reason: 'not logged in' },
        checks: [],
        messages: [],
      },
    ]);
  });
});

describe('A scenario that could not be staged', () => {
  it('is skipped with its reason, with no session and no message to grade', () => {
    const reported = unstagedScenario('omp', 'herdr-pointer');

    expect(reported).toEqual({
      harness: 'omp',
      scenario: 'herdr-pointer',
      verdict: { status: 'skipped', reason: 'the eval could not run' },
      checks: [],
      messages: [],
    });
  });
});
