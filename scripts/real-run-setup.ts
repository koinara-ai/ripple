// The setup of a real run as configuration (issue #54), for both of its modes: the ripple.toml that
// declares the run's two agents, its skill folders and, for the Herdr mode, its wake; the settings
// that choose the mode and the coordinator; and what `ripple apply` wrote into a harness
// configuration, its token and its Herdr headers. The run writes the file, runs `ripple config
// check` and `ripple apply` on it, and reads both back.

import { join } from 'node:path';
import { herdrHeaders } from '@/wake/infrastructure/adapters/herdr/herdrHeaders';
import type { LaunchPlan } from './headless-harnesses';

export type CoordinatorChoice = 'claude-code' | 'omp';

export type RunLayout = { readonly runDirectory: string; readonly workspace: string };

type Harness = CoordinatorChoice | 'opencode';

// RIPPLE_REAL_RUN_COORDINATOR, read: claude-code unless it names the other choice exactly.
export const coordinatorChoiceOf = (value: string | undefined): CoordinatorChoice => {
  const choices: CoordinatorChoice[] = ['claude-code', 'omp'];
  const choice = choices.find((each) => each === (value ?? 'claude-code'));
  if (choice === undefined) {
    throw new Error(`RIPPLE_REAL_RUN_COORDINATOR must be claude-code or omp, not "${value}"`);
  }
  return choice;
};

export type WakeMode = 'headless' | 'herdr' | 'opencode' | 'omp';

// RIPPLE_REAL_RUN_WAKE, read: headless sessions the script starts when unset, Herdr panes,
// sessions of OpenCode's shared service, or OMP sessions with the Ripple extension.
export const wakeModeOf = (value: string | undefined): WakeMode => {
  const modes: WakeMode[] = ['headless', 'herdr', 'opencode', 'omp'];
  const mode = modes.find((each) => each === (value ?? 'headless'));
  if (mode === undefined) {
    throw new Error(
      `RIPPLE_REAL_RUN_WAKE must be unset, headless, herdr, opencode or omp, not "${value}"`,
    );
  }
  return mode;
};

// RIPPLE_REAL_RUN_COORDINATOR in the Herdr run, which pairs OMP with OpenCode as its brief does.
export const herdrCoordinatorOf = (value: string | undefined): 'omp' => {
  if (value !== undefined && value !== 'omp') {
    throw new Error(
      `The Herdr run pairs an OMP coordinator with an OpenCode builder: RIPPLE_REAL_RUN_COORDINATOR must be unset or omp, not "${value}"`,
    );
  }
  return 'omp';
};

// Claude Code takes its configuration as a file on its command line; OMP reads its project's
// .omp/mcp.json, which outranks the builder's opencode.json in the same workspace.
export const coordinatorConfigurationPath = (
  layout: RunLayout,
  coordinator: CoordinatorChoice,
): string =>
  coordinator === 'omp'
    ? join(layout.workspace, '.omp', 'mcp.json')
    : join(layout.runDirectory, 'coordinator.mcp.json');

export const builderConfigurationPath = (layout: RunLayout): string =>
  join(layout.workspace, 'opencode.json');

// A TOML basic string reads JSON's escapes, and refuses the control characters, which JSON
// escapes too, except DEL (U+007F): so a JSON string, with DEL escaped, is one for any path.
export const quoteForToml = (text: string): string =>
  JSON.stringify(text).replaceAll('\u007f', '\\u007F');

// The run starts its daemon on a free port, and passes RIPPLE_PORT and RIPPLE_DATA_DIR, which
// outrank the file: so a [daemon] table only for a run that wakes through Herdr, which makes apply
// write the Herdr headers (ADR 0022).
export const composeRippleToml = (
  layout: RunLayout & { coordinator: CoordinatorChoice; wake?: 'herdr' },
): string =>
  [
    'version = 1',
    '',
    ...(layout.wake === undefined ? [] : ['[daemon]', `wake = "${layout.wake}"`, '']),
    '[[agent]]',
    'name = "coordinator"',
    `harness = ${quoteForToml(layout.coordinator)}`,
    `mcp_config = ${quoteForToml(coordinatorConfigurationPath(layout, layout.coordinator))}`,
    '',
    '[[agent]]',
    'name = "builder"',
    'harness = "opencode"',
    `mcp_config = ${quoteForToml(builderConfigurationPath(layout))}`,
    '',
    '[skill]',
    `install = [${[
      join(layout.workspace, '.claude', 'skills'),
      join(layout.workspace, '.agents', 'skills'),
    ]
      .map(quoteForToml)
      .join(', ')}]`,
    '',
  ].join('\n');

const readValueAt = (value: unknown, path: string[]): unknown =>
  path.reduce<unknown>(
    (inner, key) =>
      typeof inner === 'object' && inner !== null
        ? (inner as Record<string, unknown>)[key]
        : undefined,
    value,
  );

const entryPaths: Record<Harness, string[]> = {
  'claude-code': ['mcpServers', 'ripple'],
  omp: ['mcpServers', 'ripple'],
  opencode: ['mcp', 'servers', 'ripple'],
};

const headersOf = (configuration: unknown, harness: Harness): Record<string, unknown> => {
  const headers = readValueAt(configuration, [...entryPaths[harness], 'headers']);
  if (typeof headers !== 'object' || headers === null) {
    throw new Error(`The ${harness} configuration holds no ripple headers.`);
  }
  return headers as Record<string, unknown>;
};

export const findToken = (configuration: unknown, harness: Harness): string => {
  const header = readValueAt(configuration, [...entryPaths[harness], 'headers', 'Authorization']);
  const token = typeof header === 'string' ? /^Bearer (\S+)$/.exec(header)?.[1] : undefined;
  if (token === undefined) {
    throw new Error(`The ${harness} configuration holds no ripple token.`);
  }
  return token;
};

// The headers that tell Ripple where an agent lives in Herdr (ADR 0022), and nothing else: the
// evidence publishes them, and the Authorization header next to them holds the agent's token.
export const herdrHeadersOf = (configuration: unknown, harness: Harness): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(headersOf(configuration, harness)).filter(([name]) =>
      Object.values<string>(herdrHeaders).includes(name),
    ),
  );

// A harness plan writes its MCP configuration from a token. In a real run, ripple apply has written
// it already, so the plan is carried out without it, keeping its links, folders and command. A plan
// that would write any other file is refused: the run would no longer test what apply wrote.
export const withoutAppliedConfiguration = (
  plan: LaunchPlan,
  appliedPaths: readonly string[],
): LaunchPlan => {
  const unapplied = plan.files.find(({ path }) => !appliedPaths.includes(path));
  if (unapplied !== undefined) {
    throw new Error(`The harness plan writes ${unapplied.path}, which ripple apply did not write.`);
  }
  return { ...plan, files: [] };
};
