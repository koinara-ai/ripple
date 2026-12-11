// The repository's own settings as code: .github/repository.yml (rules in ./repository-settings.ts).
//   bun scripts/settings.ts check  validates the file; offline, and part of `bun run validate`.
//   bun scripts/settings.ts diff   reads GitHub with `gh`, prints every value it holds differently,
//                                  and exits 1 on any. Read-only.
//   bun scripts/settings.ts sync   applies the file with `gh api`.
// diff and sync need `gh` logged in as an admin of the repository the file declares, in a checkout
// of it: these endpoints are beyond what a workflow's GITHUB_TOKEN can do, so a maintainer runs
// them, not CI. Pages is applied and compared only once the repository is public.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  describeFailedRequest,
  findDifferences,
  type GhResult,
  type GitHubState,
  planReadRequests,
  planSyncRequests,
  readGitHubState,
  readSettings,
  readsPages,
  type Settings,
  summarizeDifferences,
} from './repository-settings';

type SettingsCommand = 'check' | 'diff' | 'sync';

const isSettingsCommand = (value: string): value is SettingsCommand =>
  value === 'check' || value === 'diff' || value === 'sync';

const runGh = async (args: string[]): Promise<GhResult> => {
  const child = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
};

const readGitHub = async (settings: Settings): Promise<GitHubState> => {
  const requests = planReadRequests(settings);
  const repository = await runGh(requests.repository);
  const reading = readGitHubState(settings, {
    resolved: await runGh(requests.resolved),
    repository,
    workflow: await runGh(requests.workflow),
    ...(readsPages(repository) ? { pages: await runGh(requests.pages) } : {}),
  });
  if (reading.kind === 'failure') {
    throw new Error(reading.message);
  }
  return reading.state;
};

const printLines = (lines: string[]) => {
  lines.forEach((line) => {
    console.log(line);
  });
};

const diff = async (settings: Settings): Promise<number> => {
  const summary = summarizeDifferences(
    settings,
    findDifferences(settings, await readGitHub(settings)),
  );
  printLines(summary.lines);
  return summary.exitCode;
};

const sync = async (settings: Settings): Promise<void> => {
  const plan = planSyncRequests(settings, await readGitHub(settings));
  for (const request of plan.requests) {
    const result = await runGh(request);
    if (result.exitCode !== 0) {
      throw new Error(describeFailedRequest(request, result));
    }
    console.log(`applied: gh ${request.join(' ')}`);
  }
  printLines(plan.notes);
};

const run = async (command: SettingsCommand): Promise<number> => {
  const file = join(import.meta.dir, '..', '.github', 'repository.yml');
  const reading = readSettings(Bun.YAML.parse(await readFile(file, 'utf8')));
  if (reading.kind === 'problems') {
    reading.problems.forEach((problem) => {
      console.error(`repository.yml: ${problem}`);
    });
    return 1;
  }
  switch (command) {
    case 'check':
      console.log('repository settings: repository.yml is valid');
      return 0;
    case 'diff':
      return diff(reading.settings);
    case 'sync':
      await sync(reading.settings);
      return 0;
  }
};

const command = Bun.argv[2] ?? '';
if (!isSettingsCommand(command)) {
  console.error('usage: bun scripts/settings.ts check|diff|sync');
  process.exit(2);
}
// A failure of gh, or a file that is not YAML, ends the command with its reason, never a trace.
process.exit(
  await run(command).catch((error: unknown) => {
    console.error(`repository settings: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }),
);
