// What a skill-evals run writes: the report and the curated transcripts, each redacted
// (scripts/redaction.ts) before anything cuts it.

import { curatedTranscript, type Redaction, type RunPlaces, redactRun } from './redaction';
import {
  type Check,
  describeEnd,
  grade,
  judge,
  renderPassTable,
  type SessionEnd,
  type StagedRun,
  type StoredMessage,
  type Verdict,
} from './skill-grading';
import type { Scenario } from './skill-scenarios';

// A table cell holds one line of at most 300 characters, with no angle bracket GitHub would read as
// a tag. The cut comes after the redaction, or a token across it would survive in part.
export const formatTableCell = (text: string, redaction: Redaction): string =>
  redactRun(text, redaction)
    .replaceAll(/\s+/g, ' ')
    .replaceAll('|', '\\|')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .slice(0, 300);

export type ReportedScenario = {
  harness: string;
  scenario: string;
  verdict: Verdict;
  end?: SessionEnd;
  checks: Check[];
  messages: StoredMessage[];
};

const describeVerdictLine = (result: ReportedScenario): string => {
  const reason = result.verdict.status === 'skipped' ? ` (${result.verdict.reason})` : '';
  const session = result.end === undefined ? '' : ` Session: ${describeEnd(result.end)}.`;
  return `Verdict: **${result.verdict.status}**${reason}.${session}`;
};

const renderMessageTable = (messages: StoredMessage[], redaction: Redaction): string[] =>
  messages.length === 0
    ? []
    : [
        '| Id | Kind | From | To | Reply to | State | Body |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        ...messages.map(
          (message) =>
            `| \`${message.id}\` | ${message.kind} | ${message.from} | ${message.to} | ${message.replyTo ?? ''} | ${message.state} | ${formatTableCell(message.body, redaction)} |`,
        ),
        '',
      ];

const renderChecks = (checks: Check[], redaction: Redaction): string[] =>
  checks.length === 0
    ? []
    : [
        ...checks.map(
          (check) =>
            `- [${check.passed ? 'x' : ' '}] ${check.description}: ${redactRun(check.evidence, redaction)}`,
        ),
        '',
      ];

export const renderScenarioReport = (result: ReportedScenario, redaction: Redaction): string =>
  [
    `### ${result.harness}: ${result.scenario}`,
    '',
    describeVerdictLine(result),
    '',
    ...renderChecks(result.checks, redaction),
    ...renderMessageTable(result.messages, redaction),
  ].join('\n');

type Grading = {
  harness: string;
  scenario: Scenario;
  staged: StagedRun;
  render: (raw: string) => string;
  places: RunPlaces;
};

// The verdict comes first and from the store alone: the transcript is curated after it, and cannot
// take the grade with it.
export const reportScenario = (
  grading: Grading,
): { reported: ReportedScenario; transcript: string } => {
  const { scenario, staged } = grading;
  const checks = grade(
    scenario.expectations({ seeded: staged.seeded, secret: staged.secret }),
    staged.snapshot,
  );
  const redaction = { ...grading.places, secrets: [staged.secret] };
  return {
    reported: {
      harness: grading.harness,
      scenario: scenario.id,
      verdict: judge(staged.session, checks),
      end: staged.session.end,
      checks,
      messages: staged.snapshot.messages,
    },
    transcript: curatedTranscript(staged.session.stdout, grading.render, redaction),
  };
};

export type HarnessVersion = { installed: true; version: string } | { installed: false };

export const harnessVersionOf = (result: { exitCode: number; stdout: string }): HarnessVersion =>
  result.exitCode === 0 ? { installed: true, version: result.stdout.trim() } : { installed: false };

type RunReport = {
  rippleVersion: string;
  openCodeModel: string;
  versions: { harness: string; version: HarnessVersion }[];
  results: { reported: ReportedScenario; secret: string }[];
  places: RunPlaces;
};

const describeVersion = (version: HarnessVersion) =>
  version.installed ? version.version : 'not installed';

export const renderRunReport = (report: RunReport): string =>
  [
    '# Skill evals',
    '',
    `Ripple ${report.rippleVersion}. OpenCode model: ${report.openCodeModel}.`,
    '',
    ...report.versions.map(
      ({ harness, version }) =>
        `- ${harness}: ${redactRun(describeVersion(version), { ...report.places, secrets: [] })}`,
    ),
    '',
    renderPassTable(report.results.map((result) => result.reported)),
    '',
    ...report.results.map((result) =>
      renderScenarioReport(result.reported, { ...report.places, secrets: [result.secret] }),
    ),
  ].join('\n');

// No snapshot exists to grade, so it is skipped; the run's exit code still says it did not pass.
export const unstagedScenario = (harness: string, scenario: string): ReportedScenario => ({
  harness,
  scenario,
  verdict: { status: 'skipped', reason: 'the eval could not run' },
  checks: [],
  messages: [],
});

export const skippedHarness = (
  harness: string,
  reason: string,
  scenarios: string[],
): ReportedScenario[] =>
  scenarios.map((scenario) => ({
    harness,
    scenario,
    verdict: { status: 'skipped', reason },
    checks: [],
    messages: [],
  }));
