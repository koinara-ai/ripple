// Measures Ripple's own overhead per command hook (ADR 0025, "Performance budget"): /bin/cat, an
// sh script and a bun script, each run through the real BunCommandHooks and the verdict function,
// 50 warm-up runs then 1,000 timed runs with a 20,000-character body. Rules in hook-budget-core.ts.
//   bun scripts/hook-budget.ts
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { cpus, release, tmpdir, type } from 'node:os';
import { join } from 'node:path';
import type { CommandHookRun } from '@/messaging/application/ports/CommandHooks';
import { verdictOf } from '@/messaging/domain/services/hookVerdict';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { BunCommandHooks } from '@/messaging/infrastructure/adapters/BunCommandHooks';
import { Maybe } from '@/shared/domain/Maybe';
import { expectationProblems, type Measured, measure, report } from './hook-budget-core';

const warmUps = 50;
const timedRuns = 1_000;
const folder = await mkdtemp(join(tmpdir(), 'ripple-hook-budget-'));

const fixture = async (name: string, text: string) => {
  const path = join(folder, name);
  await writeFile(path, text);
  await chmod(path, 0o755);
  return path;
};

try {
  const hooks = new BunCommandHooks({
    version: 'probe',
    workingDirectory: folder,
    graceMs: 1_000,
    log: (line) => console.error(line),
  });
  const shScript = await fixture(
    'allow.sh',
    '#!/bin/sh\ncat > /dev/null\necho \'{"decision":"allow"}\'\n',
  );
  const bunScript = await fixture(
    'allow.ts',
    `#!${process.execPath}\nawait Bun.stdin.text();\nconsole.log('{"decision":"allow"}');\n`,
  );
  const id = MessageId.generate();
  const runOf = (run: string[]): CommandHookRun => ({
    hook: { name: HookName.parse('probe').getOrThrow(), point: 'send', run, timeoutMs: 5_000 },
    message: {
      id,
      kind: Kind.create('note'),
      from: AgentName.create('lead'),
      to: AgentName.create('builder'),
      conversation: id,
      replyTo: Maybe.none(),
      trust: Maybe.none(),
      body: Body.create('x'.repeat(20_000)),
    },
  });
  const decisionOf = async (run: string[]) =>
    verdictOf(await hooks.run(runOf(run)), 'send', 'closed').decision;
  const problems = expectationProblems({
    cat: await decisionOf(['/bin/cat']),
    sh: await decisionOf([shScript]),
  });
  if (problems.length > 0) {
    throw new Error(problems.join(' '));
  }
  const timed = async (hook: string, run: string[]): Promise<Measured> => ({
    hook,
    percentiles: await measure({
      run: () => decisionOf(run),
      now: () => performance.now(),
      warmUps,
      timedRuns,
    }),
  });
  const measured = [
    await timed('/bin/cat', ['/bin/cat']),
    await timed('sh', [shScript]),
    await timed('bun', [bunScript]),
  ];
  const [cpu] = cpus();
  const machine = {
    bun: Bun.version,
    os: type(),
    release: release(),
    cpu: cpu?.model ?? 'unknown CPU',
    cores: cpus().length,
  };
  for (const line of report(machine, measured)) {
    console.log(line);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await rm(folder, { recursive: true, force: true });
}
