// The skill evals (issue #120): real headless sessions of Claude Code, OpenCode and OMP, with the
// ripple skill installed, each graded only by what the daemon stores once it ends. They spend model
// calls, so they run before a release that changes the skill, and on demand, never on every pull
// request.
//
// Usage: bun run skill-evals [claude-code|opencode|omp ...] [--scenario <id> ...]
// RIPPLE_SKILL_EVALS_OPENCODE_MODEL picks OpenCode's model (default github-copilot/claude-sonnet-5.5).
// RIPPLE_HARNESSES_DIR points at the isolated harness installs (default: dist/harnesses of the main
// checkout; scripts/real-run.ts shows how to install OMP there).
//
// Each scenario runs in a folder of its own under the system's temporary folder, outside any
// checkout, so no CLAUDE.md or AGENTS.md of the operator's reaches the session. That folder holds the
// tokens and raw transcripts and is deleted at the end, even when the run is interrupted. Only the
// redacted report and the curated transcripts stay, under dist/skill-evals/: publishing evidence is a
// curated step.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { $ } from 'bun';
import {
  claudeCode,
  type HeadlessHarness,
  harnessesDirectory,
  omp,
  openCode,
  openCodeLoginIn,
  versionEnvironment,
} from './headless-harnesses';
import { eachUntilStopping, LiveProcesses, removeOnce, stopOnInterruption } from './live-processes';
import { gitCommonDirectory, run } from './processes';
import { type RunPlaces, redactRun, runPlacesOf } from './redaction';
import {
  type HarnessVersion,
  harnessVersionOf,
  type ReportedScenario,
  renderRunReport,
  reportScenario,
  skippedHarness,
  unstagedScenario,
} from './skill-eval-report';
import { stageScenario } from './skill-eval-stage';
import { exitCodeOf, harnessReadiness, type PreflightRun, renderPassTable } from './skill-grading';
import { type HarnessName, preflightScenario, type Scenario, selectRun } from './skill-scenarios';

const selection = selectRun(process.argv.slice(2));
if ('refusal' in selection) {
  console.error(selection.refusal);
  process.exit(2);
}

const root = join(import.meta.dir, '..');
const binary = join(root, 'dist', 'ripple');
const home = homedir();
const reportDirectory = join(
  root,
  'dist',
  'skill-evals',
  new Date().toISOString().replaceAll(':', '-'),
);
const harnessesRoot = harnessesDirectory(await gitCommonDirectory(root), process.env);
const openCodeModel =
  process.env.RIPPLE_SKILL_EVALS_OPENCODE_MODEL ?? 'github-copilot/claude-sonnet-5.5';
const harnesses: Record<HarnessName, HeadlessHarness> = {
  'claude-code': claudeCode(['mcp__ripple', 'Skill', 'Read', 'Write', 'Edit', 'Glob', 'Grep']),
  opencode: openCode({ model: openCodeModel, login: openCodeLoginIn(home, process.env) }),
  omp: omp(join(harnessesRoot, 'omp')),
};

// What every step of the run needs once its temporary folder exists.
type Run = {
  rippleVersion: string;
  temporaryRoot: string;
  places: RunPlaces;
  live: LiveProcesses;
};

type Evaluated = { reported: ReportedScenario; secret: string };

const show = (evaluation: Run, text: string) =>
  redactRun(text, { ...evaluation.places, secrets: [] });

const harnessVersion = async (
  evaluation: Run,
  harness: HeadlessHarness,
): Promise<HarnessVersion> => {
  const folder = join(evaluation.temporaryRoot, 'version');
  try {
    await mkdir(folder, { recursive: true });
    const environment = versionEnvironment(process.env, harness, folder);
    return harnessVersionOf(await run(harness.versionCommand, { cwd: folder, environment }));
  } catch {
    return { installed: false };
  }
};

const stage = (evaluation: Run, name: HarnessName, scenario: Scenario, timeoutMinutes: number) =>
  stageScenario(
    {
      binary,
      rippleVersion: evaluation.rippleVersion,
      directory: join(evaluation.temporaryRoot, name, scenario.id),
      harness: harnesses[name],
      timeoutMinutes,
      live: evaluation.live,
    },
    scenario,
  );

// An interrupted run creates nothing new: no version read, no preflight session.
const preflightRun = async (
  evaluation: Run,
  name: HarnessName,
): Promise<PreflightRun | 'stopping'> => {
  if (evaluation.live.isStopping()) {
    return 'stopping';
  }
  if (!(await harnessVersion(evaluation, harnesses[name])).installed) {
    return { kind: 'not installed' };
  }
  if (evaluation.live.isStopping()) {
    return 'stopping';
  }
  const preflightMinutes = 3;
  try {
    const staged = await stage(evaluation, name, preflightScenario, preflightMinutes);
    return { kind: 'ran', session: staged.session };
  } catch (error) {
    console.error(`${name} preflight: ${show(evaluation, String(error))}`);
    return { kind: 'failed to run' };
  }
};

const writeTranscript = async (
  evaluation: Run,
  where: { name: HarnessName; scenario: Scenario },
  transcript: string,
) => {
  const directory = join(reportDirectory, where.name, where.scenario.id);
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'transcript.md'), transcript);
  } catch (error) {
    console.error(
      `${where.name} ${where.scenario.id}: no transcript: ${show(evaluation, String(error))}`,
    );
  }
};

const evaluate = async (
  evaluation: Run,
  name: HarnessName,
  scenario: Scenario,
): Promise<Evaluated & { transcript?: string }> => {
  const scenarioMinutes = 8;
  try {
    const staged = await stage(evaluation, name, scenario, scenarioMinutes);
    const graded = reportScenario({
      harness: name,
      scenario,
      staged,
      render: (raw) => harnesses[name].render(raw, scenario.subject),
      places: evaluation.places,
    });
    return { reported: graded.reported, secret: staged.secret, transcript: graded.transcript };
  } catch (error) {
    console.error(`${name} ${scenario.id}: ${show(evaluation, String(error))}`);
    return { reported: unstagedScenario(name, scenario.id), secret: '' };
  }
};

const evaluateHarness = async (evaluation: Run, name: HarnessName): Promise<Evaluated[]> => {
  const preflight = await preflightRun(evaluation, name);
  if (preflight === 'stopping') {
    return [];
  }
  const readiness = harnessReadiness(preflight);
  console.log(
    `${name}: ${readiness.status === 'ready' ? 'ready' : `skipped, ${readiness.reason}`}`,
  );
  if (readiness.status === 'skipped') {
    const ids = selection.scenarios.map((scenario) => scenario.id);
    return skippedHarness(name, readiness.reason, ids).map((reported) => ({
      reported,
      secret: '',
    }));
  }
  return eachUntilStopping(evaluation.live, selection.scenarios, async (scenario) => {
    const result = await evaluate(evaluation, name, scenario);
    if (result.transcript !== undefined) {
      await writeTranscript(evaluation, { name, scenario }, result.transcript);
    }
    console.log(`${name} ${scenario.id}: ${result.reported.verdict.status}`);
    return { reported: result.reported, secret: result.secret };
  });
};

// The scenarios' results, or nothing once the run is stopping: an interrupted run reads no version
// and writes no report, whose rows would be scenarios it never ran.
const evaluateRun = async (evaluation: Run) => {
  const results = (
    await Promise.all(selection.harnesses.map((name) => evaluateHarness(evaluation, name)))
  ).flat();
  if (evaluation.live.isStopping()) {
    return undefined;
  }
  const versions = await Promise.all(
    selection.harnesses.map(async (name) => ({
      harness: name,
      version: await harnessVersion(evaluation, harnesses[name]),
    })),
  );
  await writeFile(
    join(reportDirectory, 'report.md'),
    renderRunReport({
      rippleVersion: evaluation.rippleVersion,
      openCodeModel,
      versions,
      results,
      places: evaluation.places,
    }),
  );
  return results.map((result) => result.reported);
};

await $`bun run build`.cwd(root).quiet();
const rippleVersion = (await run([binary, '--version'])).stdout.trim();
await mkdir(reportDirectory, { recursive: true });
const temporary = { alias: tmpdir(), real: await realpath(tmpdir()) };
const temporaryRoot = await mkdtemp(join(temporary.real, 'ripple-skill-evals-'));
const evaluation: Run = {
  rippleVersion,
  temporaryRoot,
  live: new LiveProcesses(),
  places: runPlacesOf({
    checkout: root,
    harnesses: harnessesRoot,
    home,
    temporary,
    runFolder: temporaryRoot,
  }),
};
const removeTemporaryRoot = removeOnce(() => rm(temporaryRoot, { recursive: true, force: true }));
const settle = stopOnInterruption(evaluation.live, async () => {
  try {
    await removeTemporaryRoot();
  } catch (error) {
    console.error(
      `could not delete ${basename(temporaryRoot)} in the system's temporary folder, which holds ` +
        `the run's tokens; delete it by hand: ${show(evaluation, String(error))}`,
    );
  }
});
try {
  console.log(
    `skill evals: ${selection.harnesses.join(', ')}; report in ${show(evaluation, reportDirectory)}`,
  );
  const reported = await evaluateRun(evaluation);
  if (reported === undefined) {
    console.error('the run was interrupted: no report');
  } else {
    console.log(
      `\n${renderPassTable(reported)}\n\nreport: ${show(evaluation, reportDirectory)}/report.md`,
    );
    process.exitCode = exitCodeOf(reported);
  }
} finally {
  await settle();
}
