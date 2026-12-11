import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { shortestLoadBody } from './protocol';

// The parameters of `bun run load-test`, with each scenario's defaults (issue #52).

export const scenarios = [
  'steady',
  'fan-in',
  'fan-out',
  'wait-storm',
  'retries',
  'large-bodies',
  'soak',
  'harnesses',
] as const;

export type Scenario = (typeof scenarios)[number];

// The options as given; `binary` and `out` are filled in before any run (see LoadOptions).
export type ParsedOptions = {
  scenario: Scenario;
  agents: number[];
  rate: number;
  duration: number;
  workers: number | undefined;
  waitTimeout: number;
  bodySizes: number[];
  legacyShare: number;
  listen: boolean;
  sessions: number;
  history: number;
  fileDescriptorLimit: number | undefined;
  fileDescriptorSoftLimit: number | undefined;
  binary: string | undefined;
  build: boolean;
  out: string | undefined;
  sampleMilliseconds: number;
};

export type LoadOptions = Omit<ParsedOptions, 'binary' | 'out'> & { binary: string; out: string };

type Defaults = { agents: number[]; rate: number; duration: number; bodySizes: number[] };

const defaults: Record<Scenario, Defaults> = {
  steady: { agents: [10, 50, 100, 250, 500], rate: 0.5, duration: 60, bodySizes: [200] },
  'fan-in': { agents: [50, 200], rate: 0.5, duration: 60, bodySizes: [200] },
  'fan-out': { agents: [50, 200, 500], rate: 0, duration: 60, bodySizes: [200] },
  'wait-storm': { agents: [500], rate: 0.2, duration: 20, bodySizes: [200] },
  retries: { agents: [50], rate: 0, duration: 0, bodySizes: [200] },
  'large-bodies': { agents: [20], rate: 0.2, duration: 60, bodySizes: [19_990, 4_700] },
  soak: { agents: [100], rate: 0.5, duration: 1_860, bodySizes: [200] },
  harnesses: { agents: [100], rate: 0.5, duration: 0, bodySizes: [200] },
};

// A coordinator and at least one builder, or a sender and a recipient.
const scenariosOfTwo: Scenario[] = ['fan-in', 'fan-out', 'wait-storm', 'retries'];

const longestWaitSeconds = 600;

export const usage = `usage: bun run load-test --scenario <name> [options]

Runs a load scenario against the compiled ripple binary (issue #52): starts \`ripple serve\` on a
free port with its own data directory, registers the agents through the operator API, and drives
them with MCP SDK clients in both protocol eras, spread over several client processes.

Scenarios:
  steady        every agent waits in a loop and sends notes, questions and results to random peers
                at --rate; questions get answers, everything is acknowledged
  fan-in        one coordinator; every other agent sends it questions and results at --rate and
                waits for the answers
  fan-out       one coordinator hands a note to every builder at once, each answers with a result;
                repeated for --duration
  wait-storm    a thousand connections at once, --agents concurrent waits, then: cancelled waits,
                clients killed mid-wait, token rotations and removals while waiting,
                subscriptions/listen past the SDK limit, and SIGTERM under load
  retries       concurrent retries with one idempotency key, from both eras at once
  large-bodies  a fan-in with bodies of --body-size characters whose coordinator starts waiting
                halfway through, checking every read and wait batch against the 50,000-character
                budget
  soak          steady load for --duration seconds (31 minutes by default), sampling memory, file
                descriptors and the store
  harnesses     real headless Claude Code and OpenCode sessions on top of a steady synthetic load

Options:
  --agents <n[,n...]>     agents; several values run one after the other, each on a fresh daemon
  --rate <per second>     messages each sending agent sends per second
  --duration <seconds>    how long the load runs
  --workers <n>           client processes (default: one per 50 agents, at most 8)
  --wait-timeout <s>      timeout_seconds of every wait, a whole number from 1 to 600 (default 50)
  --body-size <n[,n...]>  characters in every body, 27 or more; several values run one after the other
  --legacy-share <0..1>   share of agents on the 2025-06-18 era (default 0.5); the rest pin 2026-07-28
  --no-listen             2026-era clients do not open a subscriptions/listen stream (real harnesses do)
  --sessions <n>          sessions per agent, each waiting in its own loop (default 1); the first is in
                          the agent's era and the others alternate with the other era
  --history <n>           acknowledged messages each agent has already received before the load
                          starts, as in a store that has been in use for a while (default 0);
                          written straight into the store while the daemon is stopped
  --fd-limit <n>          soft and hard open-file limit for the daemon (ulimit -n), which binds it
  --fd-soft-limit <n>     soft open-file limit alone (ulimit -S -n), such as launchd's default of
                          256; Bun raises its soft limit to the hard limit when it starts
  --binary <path>         the ripple binary (default: dist/ripple, built from this checkout first)
  --no-build              use dist/ripple as it is
  --out <dir>             where results go (default: dist/load-test/<timestamp>)
  --sample-ms <ms>        daemon sampling interval (default 1000)
  --help                  this text

Scenario defaults (agents; rate; duration; body size):
${scenarios
  .map((name) => {
    const { agents, rate, duration, bodySizes } = defaults[name];
    return `  ${name.padEnd(13)} ${agents.join(',')}; ${rate}/s; ${duration} s; ${bodySizes.join(',')}`;
  })
  .join('\n')}
`;

export class UsageError extends Error {}

const nonNegativeNumber = (name: string, text: string): number => {
  const value = Number(text);
  if (text.trim() === '' || !Number.isFinite(value) || value < 0) {
    throw new UsageError(`--${name} must be a number of 0 or more`);
  }
  return value;
};

const positiveNumber = (name: string, text: string): number => {
  const value = nonNegativeNumber(name, text);
  if (value === 0) {
    throw new UsageError(`--${name} must be more than 0`);
  }
  return value;
};

const wholeNumber = (name: string, text: string, least: number): number => {
  const value = nonNegativeNumber(name, text);
  if (!Number.isInteger(value) || value < least) {
    throw new UsageError(`--${name} must be a whole number of ${least} or more`);
  }
  return value;
};

const wholeNumbers = (name: string, text: string, least: number): number[] =>
  text.split(',').map((part) => wholeNumber(name, part, least));

const waitTimeout = (text: string): number => {
  // A wait of 0 seconds returns at once, and every agent would poll without a pause.
  const value = wholeNumber('wait-timeout', text, 1);
  if (value > longestWaitSeconds) {
    throw new UsageError(`--wait-timeout must be at most ${longestWaitSeconds}`);
  }
  return value;
};

const legacyShare = (text: string): number => {
  const value = nonNegativeNumber('legacy-share', text);
  if (value > 1) {
    throw new UsageError('--legacy-share must be from 0 to 1');
  }
  return value;
};

const optional = <Value>(text: string | undefined, read: (text: string) => Value) =>
  text === undefined ? undefined : read(text);

const isScenario = (name: string): name is Scenario =>
  (scenarios as readonly string[]).includes(name);

// parseArgs throws a TypeError for an option it does not know.
const readArguments = (args: string[]) => {
  try {
    return parseOptionsOf(args);
  } catch (error) {
    throw error instanceof TypeError ? new UsageError(error.message) : error;
  }
};

const parseOptionsOf = (args: string[]) =>
  parseArgs({
    args,
    options: {
      scenario: { type: 'string' },
      agents: { type: 'string' },
      rate: { type: 'string' },
      duration: { type: 'string' },
      workers: { type: 'string' },
      'wait-timeout': { type: 'string' },
      'body-size': { type: 'string' },
      'legacy-share': { type: 'string' },
      'no-listen': { type: 'boolean' },
      sessions: { type: 'string' },
      history: { type: 'string' },
      'fd-limit': { type: 'string' },
      'fd-soft-limit': { type: 'string' },
      binary: { type: 'string' },
      'no-build': { type: 'boolean' },
      out: { type: 'string' },
      'sample-ms': { type: 'string' },
      help: { type: 'boolean' },
    },
    strict: true,
  }).values;

const fileLimits = (softAndHard: string | undefined, softOnly: string | undefined) => {
  if (softAndHard !== undefined && softOnly !== undefined) {
    throw new UsageError('give --fd-limit or --fd-soft-limit, not both');
  }
  return {
    fileDescriptorLimit: optional(softAndHard, (text) => wholeNumber('fd-limit', text, 1)),
    fileDescriptorSoftLimit: optional(softOnly, (text) => wholeNumber('fd-soft-limit', text, 1)),
  };
};

export const parseOptions = (args: string[]): ParsedOptions | 'help' => {
  const values = readArguments(args);
  if (values.help) {
    return 'help';
  }
  const scenario = values.scenario ?? '';
  if (!isScenario(scenario)) {
    throw new UsageError(`--scenario must be one of ${scenarios.join(', ')}`);
  }
  const scenarioDefaults = defaults[scenario];
  const history = optional(values.history, (text) => wholeNumber('history', text, 0)) ?? 0;
  const fewestAgents = scenariosOfTwo.includes(scenario) || history > 0 ? 2 : 1;
  return {
    scenario,
    agents:
      optional(values.agents, (text) => wholeNumbers('agents', text, fewestAgents)) ??
      scenarioDefaults.agents,
    rate: optional(values.rate, (text) => nonNegativeNumber('rate', text)) ?? scenarioDefaults.rate,
    duration:
      optional(values.duration, (text) => nonNegativeNumber('duration', text)) ??
      scenarioDefaults.duration,
    workers: optional(values.workers, (text) => wholeNumber('workers', text, 1)),
    waitTimeout: optional(values['wait-timeout'], waitTimeout) ?? 50,
    bodySizes:
      optional(values['body-size'], (text) => wholeNumbers('body-size', text, shortestLoadBody)) ??
      scenarioDefaults.bodySizes,
    legacyShare: optional(values['legacy-share'], legacyShare) ?? 0.5,
    listen: !values['no-listen'],
    sessions: optional(values.sessions, (text) => wholeNumber('sessions', text, 1)) ?? 1,
    history,
    ...fileLimits(values['fd-limit'], values['fd-soft-limit']),
    binary: values.binary,
    build: values.binary === undefined && !values['no-build'],
    // Absolute, since the harness sessions run in a folder of their own.
    out: optional(values.out, (text) => resolve(text)),
    sampleMilliseconds:
      optional(values['sample-ms'], (text) => positiveNumber('sample-ms', text)) ?? 1_000,
  };
};

// Where results go when --out is not given: a folder named after the moment the test started.
export const defaultOut = (root: string, startedAt: Date) =>
  join(root, 'dist', 'load-test', startedAt.toISOString().replaceAll(':', '-').slice(0, 19));

// The binary built from this checkout, when --binary is not given.
export const defaultBinary = (root: string) => join(root, 'dist', 'ripple');

export const runLabel = (scenario: Scenario, agents: number, bodySize: number) =>
  `${scenario}-${agents}-agents-${bodySize}-chars`;

export const workersFor = (agents: number, requested: number | undefined): number =>
  requested ?? Math.min(8, Math.max(1, Math.ceil(agents / 50)));
