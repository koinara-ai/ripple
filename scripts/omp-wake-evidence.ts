// The evidence of the OMP wake run (issue #297), pure: its README from what the run measured, and
// what it says was left after the stop.

import type { OmpSession } from './omp-wake-verdict';
import type { RunMessage } from './run-helpers';

type RunSession = { session: OmpSession; setupPrompt: string };

export type OmpEvidence = {
  passed: boolean;
  timedOut: boolean;
  startedAt: string;
  finishedAt: string;
  commit: string;
  versions: Record<string, string>;
  preconditions: Record<string, boolean>;
  checklist: Record<string, boolean>;
  configuration: string;
  summaries: RunMessage[];
  sessions: { coordinator: RunSession; builder: RunSession };
  busyNote: { id: string; sentAt: number } | undefined;
  afterStop: string[];
};

const at = (time: number) => new Date(time).toISOString();

const checkLines = (checks: Record<string, boolean>) =>
  Object.entries(checks).map(([check, met]) => `- [${met ? 'x' : ' '}] ${check}`);

const pointerLines = (agent: string, { session, setupPrompt }: RunSession) => [
  `- ${agent}:`,
  ...session.user.map(
    (message) =>
      `  - ${at(message.created)}: ${message.text === setupPrompt ? '(the setup prompt)' : `\`${message.text}\``}`,
  ),
];

// The busy case as the run saw it: when Ripple stored the note, and every terminal end of the
// builder's turns.
export const busyCaseLine = (busyNote: OmpEvidence['busyNote'], builder: OmpSession): string =>
  busyNote === undefined
    ? 'The script never found the builder working after its first pointer had called wait, so it sent no busy note.'
    : `Ripple stored the script's note at ${at(busyNote.sentAt)}, while the builder worked on a turn its first pointer started, after that turn's first tool call returned. The ends of the builder's turns (terminal \`agent_end\` frames): ${builder.turnEnds.map(at).join(', ') || 'none'}. The builder's first pointer after the note is above.`;

// What the run says was left after the stop, from what it counted.
export const afterStopLines = (left: {
  processes: number;
  runSecretFiles: number;
  homeSecretFiles: number;
}): string[] => [
  `${left.processes === 0 ? 'No' : left.processes} process's environment or command named the run folder after the stop (\`ps -axEww\`), the sessions' OMP daemons included, since each one's OMP_DAEMON_DIR is in the run folder.`,
  `The run's secrets were removed at its end, and ${left.runSecretFiles === 0 ? 'no file' : `${left.runSecretFiles} files`} of the run folder held a token afterwards (searched in memory, counted only).`,
  `${left.homeSecretFiles === 0 ? 'No file' : `${left.homeSecretFiles} files`} of the harness's own HOME changed during the run held a token afterwards (searched in memory, counted only); each extension was written to its workspace's \`.omp/extensions/\`, never there.`,
];

export const composeOmpReadme = (evidence: OmpEvidence): string =>
  [
    '# Real run: waking idle agents in OMP through the Ripple extension',
    '',
    `Run from ${evidence.startedAt} to ${evidence.finishedAt}, at commit \`${evidence.commit}\`. Outcome: **${evidence.passed ? 'passed' : 'failed'}**${evidence.timedOut ? ' (timed out)' : ''}.`,
    '',
    'A coordinator and a builder, each a long-lived OMP session in its RPC mode, in a workspace of its own, exchanged a handover, a question, an answer and a result through a daemon whose `ripple.toml` says `[daemon] wake = "in-session"` and nothing else, all started by `RIPPLE_REAL_RUN_WAKE=omp bun run real-run` (`scripts/real-run.ts`, `scripts/omp-run.ts`). `ripple apply` registered both agents and wrote each workspace\'s `.omp/mcp.json`; `ripple wake install omp --dir <workspace>/.omp` wrote the extension into each workspace. The script sent each session one setup prompt on its RPC wire; every later turn began with a pointer the extension sent from inside its own session, when OMP reported it idle with nothing pending.',
    '',
    '## Versions and configuration',
    '',
    ...Object.entries(evidence.versions).map(([name, value]) => `- ${name}: ${value}`),
    '',
    '```toml',
    evidence.configuration.trimEnd(),
    '```',
    '',
    '## Preconditions, asserted before anything was sent',
    '',
    ...checkLines(evidence.preconditions),
    '',
    '## The checklist',
    '',
    ...checkLines(evidence.checklist),
    '',
    '| Sent at | Kind | From | To | State | Id |',
    '| --- | --- | --- | --- | --- | --- |',
    ...evidence.summaries.map(
      (message) =>
        `| ${message.sent_at} | ${message.kind} | ${message.from} | ${message.to} | ${message.state} | \`${message.id}\` |`,
    ),
    '',
    '## The pointers as received',
    '',
    'Every user message of each session, from its RPC transcript (`message_end` frames of role `user`), each with the time the script read it:',
    '',
    ...pointerLines('coordinator', evidence.sessions.coordinator),
    ...pointerLines('builder', evidence.sessions.builder),
    '',
    '## The busy case',
    '',
    busyCaseLine(evidence.busyNote, evidence.sessions.builder.session),
    '',
    '## After the run',
    '',
    ...evidence.afterStop.map((line) => `- ${line}`),
    '',
    '## Files',
    '',
    '- `messages.md`: every message, as `ripple inspect message` prints it.',
    '- `daemon.log`: the daemon log on stderr.',
    "- `idle-timeout/`: the measurement of Bun's idle timeout on a held request (ADR 0043).",
    "- `rpc-probe/`: the probe of OMP's RPC mode: a project extension loads, an idle send starts a turn, and OMP reports idle inside `agent_end`.",
    '',
    'Harness transcripts are never published: only the user messages above come from the sessions.',
    '',
  ].join('\n');
