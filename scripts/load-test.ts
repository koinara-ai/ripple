// The load test of issue #52: many agents talking at once through one `ripple serve`, built from
// this checkout. `bun run load-test --help` lists the scenarios and their parameters, and
// docs/evidence/load-test/ holds the report of the measured runs.
//
// Each run starts the compiled binary on a free port with its own data directory under the output
// folder, registers its agents through the operator API, and drives them with MCP SDK clients in
// both protocol eras, spread over several client processes so the clients do not become the
// bottleneck. It samples the daemon's memory, CPU, file descriptors and store from outside, stops
// it gracefully, and then reads the store to find any message that was lost or delivered twice.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';
import { harnesses } from './load-test/harnesses';
import {
  defaultBinary,
  defaultOut,
  type LoadOptions,
  type ParsedOptions,
  parseOptions,
  runLabel,
  UsageError,
  usage,
} from './load-test/options';
import type { RunSettings } from './load-test/plans';
import type { RunResult } from './load-test/results';
import { abandonOpenRuns } from './load-test/run';
import { fanIn, fanOut, largeBodies, retries, steady } from './load-test/scenarios';
import { renderSummary } from './load-test/summary';
import { waitStorm } from './load-test/wait-storm';

const root = join(import.meta.dir, '..');

const readOptions = (): ParsedOptions | undefined => {
  try {
    const parsed = parseOptions(process.argv.slice(2));
    if (parsed === 'help') {
      console.log(usage);
      return undefined;
    }
    return parsed;
  } catch (error) {
    console.error(error instanceof UsageError ? error.message : String(error));
    console.error(usage);
    process.exit(2);
  }
};

const runScenario = async (settings: RunSettings): Promise<RunResult[]> => {
  switch (settings.options.scenario) {
    case 'steady':
    case 'soak':
      return [await steady(settings)];
    case 'fan-in':
      return [await fanIn(settings)];
    case 'fan-out':
      return [await fanOut(settings)];
    case 'wait-storm':
      return waitStorm(settings);
    case 'retries':
      return [await retries(settings)];
    case 'large-bodies':
      return [await largeBodies(settings)];
    case 'harnesses':
      return [await harnesses(settings)];
  }
};

// Fills in the binary, built from this checkout unless another was named, and the output folder.
const resolve = async (options: ParsedOptions): Promise<LoadOptions> => {
  if (options.build) {
    await $`bun run build`.cwd(root).quiet();
  }
  const out = options.out ?? defaultOut(root, new Date());
  await mkdir(out, { recursive: true });
  return { ...options, binary: options.binary ?? defaultBinary(root), out };
};

// A signal skips the finally below, so it abandons the open runs itself, then exits as killed. A
// second signal waits for the same cleanup, and a run that fails meanwhile waits for it too.
const signals = [
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as const;
let signalled: Promise<void> | undefined;
for (const [signal, exitCode] of signals) {
  process.on(signal, () => {
    signalled ??= abandonOpenRuns().finally(() => process.exit(exitCode));
  });
}

const options = readOptions();
if (options !== undefined) {
  const resolved = await resolve(options);
  const { out } = resolved;
  const rippleVersion = (await $`${resolved.binary} --version`.quiet().text()).trim();
  const results: RunResult[] = [];
  try {
    for (const agents of resolved.agents) {
      for (const bodySize of resolved.bodySizes) {
        const label = runLabel(resolved.scenario, agents, bodySize);
        console.error(`load test: ${label}`);
        results.push(...(await runScenario({ options: resolved, label, agents, bodySize })));
        await writeFile(join(out, 'summary.md'), renderSummary(results, rippleVersion));
      }
    }
  } catch (error) {
    await signalled;
    throw error;
  } finally {
    await abandonOpenRuns();
  }
  console.log(renderSummary(results, rippleVersion));
  console.error(`load test: results in ${out}`);
}
