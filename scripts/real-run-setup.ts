// The setup of a real run as configuration (issue #54): the ripple.toml that declares the run's
// two agents and its skill folders, and the token `ripple apply` wrote into a harness
// configuration. scripts/real-run.ts writes the file, runs `ripple config check` and
// `ripple apply` on it, and reads the coordinator's token back.

import { join } from 'node:path';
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
const quoteForToml = (text: string): string => JSON.stringify(text).replaceAll('\u007f', '\\u007F');

// No [daemon] table: the run starts its daemon on a free port, and passes RIPPLE_PORT and
// RIPPLE_DATA_DIR, which outrank the file.
export const composeRippleToml = (layout: RunLayout & { coordinator: CoordinatorChoice }): string =>
  [
    'version = 1',
    '',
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

export const findToken = (configuration: unknown, harness: Harness): string => {
  const entryPaths: Record<Harness, string[]> = {
    'claude-code': ['mcpServers', 'ripple'],
    omp: ['mcpServers', 'ripple'],
    opencode: ['mcp', 'servers', 'ripple'],
  };
  const header = readValueAt(configuration, [...entryPaths[harness], 'headers', 'Authorization']);
  const token = typeof header === 'string' ? /^Bearer (\S+)$/.exec(header)?.[1] : undefined;
  if (token === undefined) {
    throw new Error(`The ${harness} configuration holds no ripple token.`);
  }
  return token;
};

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
