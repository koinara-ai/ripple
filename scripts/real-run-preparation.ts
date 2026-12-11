// The preparation of a real run, for both of its modes: the task its coordinator hands over, the
// workspace it starts from, its setup as configuration (issue #54) with `ripple config check` and
// `ripple apply`, and the harness versions its evidence names.

import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';
import { type HeadlessHarness, versionEnvironment } from './headless-harnesses';
import { commitFiles, run, runOrThrow, startRepository } from './processes';
import {
  builderConfigurationPath,
  type CoordinatorChoice,
  composeRippleToml,
  coordinatorConfigurationPath,
  findToken,
  herdrHeadersOf,
  type RunLayout,
} from './real-run-setup';
import { rippleEnvironment } from './ripple-daemon';

export const task = [
  'Implement slugify(text: string): string in src/slugify.ts and export it.',
  'Rules: lowercase; words joined by single hyphens; no leading or trailing hyphen; punctuation removed.',
  'Ask me before you decide how accented letters such as "é" or "ñ" are handled.',
  'Add tests in src/slugify.test.ts for every rule and run `bun test` in the workspace.',
  'Report back with a result reply in this conversation: the files you changed, the test command and its output.',
].join(' ');

export const prepareWorkspace = async (workspace: string) => {
  await mkdir(join(workspace, 'src'), { recursive: true });
  await writeFile(
    join(workspace, 'src', 'slugify.ts'),
    "export const slugify = (_text: string): string => {\n  throw new Error('not implemented');\n};\n",
  );
  await writeFile(
    join(workspace, 'README.md'),
    '# Workspace\n\nA small task for the Ripple real run.\n',
  );
  await startRepository(workspace);
  await commitFiles({
    workspace,
    author: 'ripple',
    message: 'chore: start workspace',
    files: ['src/slugify.ts', 'README.md'],
  });
};

type RunPreparation = {
  root: string;
  binary: string;
  layout: RunLayout;
  dataDirectory: string;
  configuration: string;
  coordinator: CoordinatorChoice;
  wake?: 'herdr';
};

// Builds ripple, makes the run's folders and workspace, writes its ripple.toml and checks it.
// Returns the ripple.toml's path.
export const prepareRun = async (preparation: RunPreparation): Promise<string> => {
  const { root, binary, layout, dataDirectory, configuration, coordinator, wake } = preparation;
  await $`bun run build`.cwd(root).quiet();
  await mkdir(dataDirectory, { recursive: true });
  await chmod(dataDirectory, 0o700);
  await mkdir(configuration, { recursive: true });
  await prepareWorkspace(layout.workspace);
  const configurationFile = join(layout.runDirectory, 'ripple.toml');
  await writeFile(
    configurationFile,
    composeRippleToml({ ...layout, coordinator, ...(wake === undefined ? {} : { wake }) }),
  );
  await runOrThrow([binary, 'config', 'check', '--config', configurationFile]);
  return configurationFile;
};

type Application = {
  binary: string;
  configurationFile: string;
  layout: RunLayout;
  coordinator: CoordinatorChoice;
  dataDirectory: string;
  port: number;
};

// Runs `ripple apply` against the run's daemon, then reads back what it wrote, at once, before any
// session can touch the files: each agent's token, which collects the conversation and is redacted
// from the evidence, and the Herdr headers, which the evidence shows.
export const applyRun = async (application: Application) => {
  const { binary, configurationFile, layout, coordinator, dataDirectory, port } = application;
  await runOrThrow([binary, 'apply', '--config', configurationFile], {
    env: rippleEnvironment(dataDirectory, port),
  });
  const paths = {
    coordinator: coordinatorConfigurationPath(layout, coordinator),
    builder: builderConfigurationPath(layout),
  };
  const coordinatorFile = JSON.parse(await readFile(paths.coordinator, 'utf8'));
  const builderFile = JSON.parse(await readFile(paths.builder, 'utf8'));
  return {
    paths,
    tokens: {
      coordinator: findToken(coordinatorFile, coordinator),
      builder: findToken(builderFile, 'opencode'),
    },
    herdrHeaders: {
      coordinator: herdrHeadersOf(coordinatorFile, coordinator),
      builder: herdrHeadersOf(builderFile, 'opencode'),
    },
  };
};

// A harness's version, read the way its session runs: in the run's folder, with its environment.
export const versionOf = async (harness: HeadlessHarness, runDirectory: string) =>
  (
    await run(harness.versionCommand, {
      cwd: runDirectory,
      environment: versionEnvironment(process.env, harness, runDirectory),
    })
  ).stdout.trim();
