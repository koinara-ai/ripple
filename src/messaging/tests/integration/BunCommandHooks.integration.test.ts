import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AuditEventDto } from '@/messaging/application/AuditEventDto';
import type { CommandHookRun } from '@/messaging/application/ports/CommandHooks';
import type { GatedMessage } from '@/messaging/domain/entities/Message';
import { verdictOf } from '@/messaging/domain/services/hookVerdict';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Body } from '@/messaging/domain/value-objects/Body';
import type { GatePoint, Verdict } from '@/messaging/domain/value-objects/Hook';
import { HookName } from '@/messaging/domain/value-objects/HookName';
import type { HookReport } from '@/messaging/domain/value-objects/HookReport';
import { Kind } from '@/messaging/domain/value-objects/Kind';
import { MessageId } from '@/messaging/domain/value-objects/MessageId';
import { BunCommandHooks } from '@/messaging/infrastructure/adapters/BunCommandHooks';
import type { Timer } from '@/messaging/infrastructure/adapters/HookRun';
import { Maybe } from '@/shared/domain/Maybe';

const graceMs = 200;
let folder = '';
let logged: string[] = [];
let pidFiles: string[] = [];
let testNumber = 0;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'ripple-hooks-')));
  logged = [];
  pidFiles = [];
});

// A fixture that started a child of its own records the child's pid; whatever is still running
// when the test ends is killed.
afterEach(() => {
  mock.restore();
  testNumber += 1;
  for (const file of pidFiles) {
    if (existsSync(file)) {
      const pid = Number(readFileSync(file, 'utf8').trim());
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // It already ended.
      }
    }
  }
  rmSync(folder, { recursive: true, force: true });
});

// Each adapter logs into the array of the test that made it, so a line a process of an earlier
// test logs after its report never reaches a later test.
const adapter = (
  settings: Partial<{
    log: (line: string) => void;
    timer: Timer;
    slots: number;
    now: () => number;
  }> = {},
) => {
  const lines = logged;
  return new BunCommandHooks({
    version: '9.9.9',
    workingDirectory: folder,
    graceMs,
    log: (line) => {
      lines.push(line);
    },
    ...settings,
  });
};

// The timeouts and ends of grace the adapter starts, which a test fires itself, by their length,
// instead of waiting for them.
const manualTimers = () => {
  const started: { task: () => void; milliseconds: number; isCancelled: boolean }[] = [];
  const timer: Timer = (task, milliseconds) => {
    const entry = { task, milliseconds, isCancelled: false };
    started.push(entry);
    return () => {
      entry.isCancelled = true;
    };
  };
  return {
    timer,
    fire: (milliseconds: number) => {
      for (const entry of started.filter((each) => each.milliseconds === milliseconds)) {
        started.splice(started.indexOf(entry), 1);
        if (!entry.isCancelled) {
          entry.task();
        }
      }
    },
    isLive: (milliseconds: number) =>
      started.some((entry) => entry.milliseconds === milliseconds && !entry.isCancelled),
  };
};

const pidIn = (file: string) => Number(readFileSync(file, 'utf8').trim());

// A shell script fixture, executable, in the test's own folder. Each loop sleeps in short steps,
// so SIGTERM ends it (bun-runtime-facts, #345), and ends on its own within a bounded time.
const script = (name: string, text: string): string => {
  const path = join(folder, name);
  writeFileSync(path, `#!/bin/sh\n${text}\n`);
  chmodSync(path, 0o755);
  return path;
};

const message = (body = 'Ready for review.', extra: Partial<GatedMessage> = {}): GatedMessage => {
  const id = MessageId.generate();
  return {
    id,
    kind: Kind.create('note'),
    from: AgentName.create('lead'),
    to: AgentName.create('builder'),
    conversation: id,
    replyTo: Maybe.none(),
    trust: Maybe.none(),
    body: Body.create(body),
    ...extra,
  };
};

const runOf = (
  run: string[],
  {
    point = 'deliver',
    timeoutMs = 2_000,
    body,
  }: { point?: GatePoint; timeoutMs?: number; body?: string } = {},
): CommandHookRun => ({
  hook: { name: HookName.parse('scan').getOrThrow(), point, run, timeoutMs },
  message: message(body),
});

const runHook = (run: string[], options: Parameters<typeof runOf>[1] = {}) =>
  adapter().run(runOf(run, options));

const judge = (report: HookReport, point: GatePoint = 'deliver') =>
  verdictOf(report, point, 'closed');

const failure = (cause: string): Verdict => ({ decision: 'fail', cause, onFailure: 'closed' });

// Polls an observable fact, failing after a bound, never judging by elapsed time.
// Polls an observable fact for at most 2 s, within bun's 5 s per test, and stops polling once its
// test has ended, so a poll never reaches into the next test's folder.
const waitFor = async (condition: () => boolean, what: string) => {
  const test = testNumber;
  const deadline = performance.now() + 2_000;
  while (!condition()) {
    if (performance.now() > deadline || test !== testNumber) {
      throw new Error(`Waited in vain for ${what}.`);
    }
    await Bun.sleep(10);
  }
};

// A zombie is not alive: it waits only for its parent to reap it, which a container without an
// init never does. Linux tells the state in /proc, macOS through ps.
const stateOf = (pid: number) => {
  if (process.platform === 'linux') {
    try {
      return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)?.charAt(0) ?? '';
    } catch {
      return ''; // reaped: a process can vanish between a check and the read, so read once
    }
  }
  return Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)])
    .stdout.toString()
    .trim();
};

// The hook itself is the adapter's child: gone once Bun has reaped it and knows how it ended.
const isReaped = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const state = stateOf(pid);
  return state !== '' && !state.startsWith('Z');
};

describe('A command hook run as a process', () => {
  describe('its stdout and exit', () => {
    it.each([
      ['nothing', ''],
      ['JSON whitespace only', "printf ' \\t\\r\\n'"],
    ])('allows a hook that exits 0 printing %s', async (_case, print) => {
      const hook = script('hook.sh', `${print}\nexit 0`);

      expect(judge(await runHook([hook]))).toEqual({ decision: 'allow' });
    });

    it.each([
      ['a no-break space', "printf '\\302\\240'"],
      ['a byte order mark', 'printf \'\\357\\273\\277{"decision":"allow"}\''],
      ['invalid UTF-8', "printf '{\\377}'"],
      ['two objects', "printf '{}{}'"],
    ])('fails a hook that prints %s', async (_case, print) => {
      const hook = script('hook.sh', `${print}\nexit 0`);

      expect(judge(await runHook([hook]))).toEqual(failure('printed no JSON object'));
    });

    it('refuses a hook that exits 2, with its stderr as the reason and its stdout ignored', async () => {
      const hook = script('hook.sh', 'printf \'{"decision":"allow"}\'\nprintf why >&2\nexit 2');

      expect(judge(await runHook([hook]))).toMatchObject({
        decision: 'refuse',
        reason: { value: 'why' },
      });
    });

    it.each([
      ['nothing', ''],
      ['whitespace only', "printf ' \\n\\t ' >&2"],
    ])('fails an exit 2 whose stderr holds %s', async (_case, print) => {
      const hook = script('hook.sh', `${print}\nexit 2`);

      expect(judge(await runHook([hook]))).toEqual(failure('gave an empty reason'));
    });

    it.each([1, 255])('fails a hook that exits with status %d', async (status) => {
      const hook = script('hook.sh', `exit ${status}`);

      expect(judge(await runHook([hook]))).toEqual(failure(`exited with status ${status}`));
    });

    it.each([
      ['KILL', 'SIGKILL'],
      ['SEGV', 'SIGSEGV'],
    ])('fails a hook stopped by %s, and logs the signal', async (signal, name) => {
      const hook = script('hook.sh', `kill -${signal} $$`);

      expect(judge(await runHook([hook]))).toEqual(failure(`was stopped by ${name}`));
      expect(logged).toContain(`hook scan was stopped by ${name}`);
    });

    it('allows exactly 131,072 bytes of whitespace on stdout', async () => {
      const hook = script('hook.sh', "head -c 131072 /dev/zero | tr '\\0' ' '\nexit 0");

      expect(judge(await runHook([hook]))).toEqual({ decision: 'allow' });
    });

    it('fails 131,073 bytes on stdout as a passed cap, and logs it', async () => {
      const hook = script('hook.sh', "head -c 131073 /dev/zero | tr '\\0' ' '\nexit 0");

      expect(judge(await runHook([hook]))).toEqual(failure('printed more than 128 KiB'));
      expect(logged).toContain('hook scan printed more than 128 KiB, so it was stopped');
    });

    it('fails a hook that passes the cap and then exits 2, on every run', async () => {
      const hook = script(
        'hook.sh',
        "head -c 131073 /dev/zero | tr '\\0' ' '\necho why >&2\nexit 2",
      );

      const verdicts = [];
      for (let run = 0; run < 10; run += 1) {
        verdicts.push(judge(await runHook([hook])));
      }

      expect(verdicts).toEqual(
        Array.from({ length: 10 }, () => failure('printed more than 128 KiB')),
      );
    });

    it('keeps 8,192 bytes of a stderr past 8 KiB written in several parts, which is never a passed cap', async () => {
      const hook = script(
        'hook.sh',
        "i=0\nwhile [ $i -lt 20 ]; do head -c 1000 /dev/zero | tr '\\0' 'e' >&2; sleep 0.01; i=$((i+1)); done\nexit 0",
      );

      const report = await runHook([hook]);

      expect(judge(report)).toEqual({ decision: 'allow' });
      expect(report.happening).toMatchObject({ happened: 'ended', stderr: 'e'.repeat(8_192) });
    });
  });

  describe('a hook that cannot start', () => {
    it.each([
      ['a missing path', () => join(folder, 'missing')],
      [
        'a file without the execute bit',
        () => {
          const path = join(folder, 'plain.sh');
          writeFileSync(path, '#!/bin/sh\nexit 0\n');
          return path;
        },
      ],
      [
        'a directory',
        () => {
          const path = join(folder, 'folder');
          mkdirSync(path);
          return path;
        },
      ],
    ])('fails %s, and logs it', async (_case, pathOf) => {
      expect(judge(await runHook([pathOf()]))).toEqual(failure('could not start'));
      expect(logged.some((line) => line.startsWith('hook scan could not start: '))).toBe(true);
    });
  });

  describe('its timeout', () => {
    it('reports a hook that sleeps past its timeout as timed out, and logs it', async () => {
      const hook = script('hook.sh', 'i=0\nwhile [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done');

      expect(judge(await runHook([hook], { timeoutMs: 100 }))).toEqual(
        failure('timed out after 100 ms'),
      );
      expect(logged).toContain('hook scan timed out after 100 ms');
    });

    it('reports a hook that ignores SIGTERM as timed out while it still runs, then kills it with SIGKILL', async () => {
      const pidFile = join(folder, 'hook.pid');
      pidFiles.push(pidFile);
      const hook = script(
        'hook.sh',
        `trap '' TERM\necho $$ > '${pidFile}'\ni=0\nwhile [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done`,
      );
      const timers = manualTimers();
      const run = adapter({ timer: timers.timer }).run(runOf([hook], { timeoutMs: 1_500 }));
      await waitFor(
        () => existsSync(pidFile) && readFileSync(pidFile, 'utf8').includes('\n'),
        'the fixture to start',
      );

      timers.fire(1_500);
      const report = await run;

      const pid = pidIn(pidFile);
      expect(judge(report)).toEqual(failure('timed out after 1500 ms'));
      expect(isAlive(pid)).toBe(true);
      timers.fire(graceMs);
      await waitFor(() => !isAlive(pid), 'the hook to be killed');
      expect(logged).toEqual([
        'hook scan timed out after 1500 ms',
        `hook scan did not end within ${graceMs} ms of SIGTERM, so it was killed with SIGKILL`,
      ]);
    });

    it('sends SIGTERM at the timeout, and logs no SIGKILL for a hook that ended on it', async () => {
      const pidFile = join(folder, 'hook.pid');
      const marker = join(folder, 'terminated');
      pidFiles.push(pidFile);
      const hook = script(
        'hook.sh',
        `trap 'echo done > "${marker}"; exit 0' TERM\necho $$ > '${pidFile}'\ni=0\nwhile [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done`,
      );
      const timers = manualTimers();
      const run = adapter({ timer: timers.timer }).run(runOf([hook], { timeoutMs: 1_500 }));
      await waitFor(
        () => existsSync(pidFile) && readFileSync(pidFile, 'utf8').includes('\n'),
        'the fixture to start',
      );

      timers.fire(1_500);
      const report = await run;

      await waitFor(() => existsSync(marker), 'the hook to get SIGTERM');
      await waitFor(() => isReaped(pidIn(pidFile)), 'the hook to end');
      timers.fire(graceMs);
      expect(judge(report)).toEqual(failure('timed out after 1500 ms'));
      const ownLines = logged.filter((line) => !line.startsWith('hook scan: '));
      expect(ownLines).toEqual(['hook scan timed out after 1500 ms']);
    });

    it('reports a hook whose child keeps stdout open after it exits 0 as timed out', async () => {
      const pidFile = join(folder, 'child.pid');
      pidFiles.push(pidFile);
      const hook = script(
        'hook.sh',
        `(i=0; while [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done) &\necho $! > '${pidFile}'\nexit 0`,
      );

      expect(judge(await runHook([hook], { timeoutMs: 300 }))).toEqual(
        failure('timed out after 300 ms'),
      );
    });
  });

  describe('a hostile body', () => {
    const hostile = (pwned: string) =>
      [
        `$(touch ${pwned})`,
        `\`touch ${pwned}\``,
        `; rm -rf x`,
        `' " \\ | && ${'$'}HOME`,
        'second line',
      ].join('\n');

    it('reaches the hook as data on stdin, never as argv or shell syntax', async () => {
      const pwned = join(folder, 'pwned');
      const argvFile = join(folder, 'argv');
      const stdinFile = join(folder, 'stdin');
      const hook = script(
        'hook.sh',
        `printf '%s\\n' "$#" "$@" > '${argvFile}'\ncat > '${stdinFile}'\nexit 0`,
      );
      const run = { ...runOf([hook, '--strict']), message: message(hostile(pwned)) };

      const report = await adapter().run(run);

      expect(judge(report)).toEqual({ decision: 'allow' });
      expect(readFileSync(argvFile, 'utf8')).toBe('1\n--strict\n');
      expect(JSON.parse(readFileSync(stdinFile, 'utf8'))).toEqual({
        ripple: '9.9.9',
        hook: 'scan',
        on: 'deliver',
        message: {
          id: run.message.id.value,
          kind: 'note',
          from: 'lead',
          to: 'builder',
          conversation: run.message.id.value,
          body: hostile(pwned),
        },
      });
      expect(existsSync(pwned)).toBe(false);
    });

    it('names the message replied to and the trust mark once they are set', async () => {
      const stdinFile = join(folder, 'stdin');
      const hook = script('hook.sh', `cat > '${stdinFile}'\nexit 0`);
      const original = MessageId.generate();
      const run = {
        ...runOf([hook]),
        message: message('Done.', {
          conversation: original,
          replyTo: Maybe.some(original),
          trust: Maybe.some('untrusted'),
        }),
      };

      await adapter().run(run);

      expect(JSON.parse(readFileSync(stdinFile, 'utf8')).message).toMatchObject({
        conversation: original.value,
        reply_to: original.value,
        trust: 'untrusted',
      });
    });

    it('is judged by exit alone when the hook never reads its largest input', async () => {
      const rejections: unknown[] = [];
      const onRejection = (reason: unknown) => rejections.push(reason);
      process.on('unhandledRejection', onRejection);
      const hook = script('hook.sh', 'exit 0');

      const report = await runHook([hook], { body: '😀'.repeat(10_000) });

      await runHook([script('later.sh', 'exit 0')]);
      process.off('unhandledRejection', onRejection);
      expect(judge(report)).toEqual({ decision: 'allow' });
      expect(rejections).toEqual([]);
    });

    it('times out a hook that never reads its largest input and sleeps', async () => {
      const hook = script('hook.sh', 'i=0\nwhile [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done');

      const report = await runHook([hook], { body: '😀'.repeat(10_000), timeoutMs: 200 });

      expect(judge(report)).toEqual(failure('timed out after 200 ms'));
    });

    it('fails /bin/cat echoing its input, even when the body holds an allow', async () => {
      const report = await runHook(['/bin/cat'], { body: '{"decision":"allow"}' });

      expect(judge(report)).toEqual(failure('answered no decision'));
    });

    it('stops reading a hook that repeats its input past the cap', async () => {
      const hook = script(
        'hook.sh',
        'input=$(cat)\ni=0\nwhile [ $i -lt 200 ]; do printf %s "$input"; i=$((i+1)); done',
      );

      const report = await runHook([hook], { body: 'x'.repeat(20_000) });

      expect(judge(report)).toEqual(failure('printed more than 128 KiB'));
    });
  });

  describe('its stderr in the log', () => {
    it('prefixes every line of a deliver hook, and makes its control characters spaces', async () => {
      const hook = script('hook.sh', 'cat >&2\nprintf "\\033[31mred\\rback\\n" >&2\nexit 0');

      await runHook([hook], { body: 'one\ntwo\u2028three' });

      expect(logged.length).toBeGreaterThan(1);
      expect(logged.every((line) => line.startsWith('hook scan: '))).toBe(true);
      expect(logged.some((line) => /[\p{Cc}\u2028\u2029]/u.test(line))).toBe(false);
      expect(logged.some((line) => line.endsWith('}} [31mred'))).toBe(true);
      expect(logged).toContain('hook scan: back');
    });

    it('logs no blank or whitespace-only line of a deliver hook stderr', async () => {
      const hook = script('hook.sh', "printf 'first\\n\\n   \\nsecond\\n' >&2\nexit 0");

      await runHook([hook]);

      expect(logged).toEqual(['hook scan: first', 'hook scan: second']);
    });

    it('logs nothing for a send hook that wrote nothing to stderr', async () => {
      const hook = script('hook.sh', 'exit 0');

      await runHook([hook], { point: 'send' });

      expect(logged).toEqual([]);
    });

    it('logs only the size of a send hook stderr, never its text', async () => {
      const canary = ['canary', 'body', String(Date.now())].join('-');
      const hook = script('hook.sh', 'cat >&2\nexit 0');
      const run = runOf([hook], { point: 'send', body: canary });
      const input = { ripple: '9.9.9', hook: 'scan', on: 'send', message: {} };

      await adapter().run(run);

      expect(logged.join('\n')).not.toContain(canary);
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatch(/^hook scan wrote \d+ bytes to stderr$/);
      expect(Number(logged[0]?.match(/\d+/)?.[0])).toBeGreaterThan(JSON.stringify(input).length);
    });
  });

  describe('its process', () => {
    it("runs in the given folder with the daemon's environment plus RIPPLE_HOOK and RIPPLE_ON, and never an agent's token", async () => {
      const daemonEnvironment = { ...process.env };
      process.env.RIPPLE_TOKEN = ['rpl', 'agent', 'token'].join('_');

      const report = await runHook(['/usr/bin/env', '-0'], { point: 'send' }).finally(() => {
        delete process.env.RIPPLE_TOKEN;
      });
      const where = await runHook(['/bin/pwd']);

      const environment = Object.fromEntries(
        new TextDecoder()
          .decode((report.happening as { stdout: Uint8Array }).stdout)
          .split('\0')
          .filter((entry) => entry !== '')
          .map((entry) => [
            entry.slice(0, entry.indexOf('=')),
            entry.slice(entry.indexOf('=') + 1),
          ]),
      );
      expect(environment).toEqual({ ...daemonEnvironment, RIPPLE_HOOK: 'scan', RIPPLE_ON: 'send' });
      expect(
        new TextDecoder().decode((where.happening as { stdout: Uint8Array }).stdout).trim(),
      ).toBe(folder);
    });
  });
  describe('how a run ends', () => {
    // Each fixture leaves a child in its group, which must not outlive the run.
    const withChild = (pidFile: string, rest: string) =>
      `echo $$ > '${pidFile}.hook'\n(i=0; while [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done) >/dev/null 2>&1 &\necho $! > '${pidFile}'\n${rest}`;
    const sleeping = 'i=0\nwhile [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done';
    const flooding = `head -c 200000 /dev/zero | tr '\\0' ' '\n${sleeping}`;
    const endings = [
      ['an exit', 'exit 0', 2_000, { happened: 'ended' }, []],
      [
        'a timeout',
        sleeping,
        1_500,
        { happened: 'timed-out' },
        ['hook scan timed out after 1500 ms'],
      ],
      [
        'a passed cap',
        flooding,
        2_000,
        { happened: 'passed-cap' },
        ['hook scan printed more than 128 KiB, so it was stopped'],
      ],
    ] as const;

    it.each(endings)(
      'leaves nothing of the group alive after %s, and logs no signal it sent',
      async (_case, rest, timeoutMs, happening, lines) => {
        const childFile = join(folder, 'child.pid');
        pidFiles.push(childFile);
        const timers = manualTimers();
        const hooks = adapter({ timer: timers.timer });
        const run = hooks.run(
          runOf([script('hook.sh', withChild(childFile, rest))], { timeoutMs }),
        );
        await waitFor(
          () => existsSync(childFile) && readFileSync(childFile, 'utf8').includes('\n'),
          'the child pid',
        );

        if (happening.happened === 'timed-out') {
          timers.fire(timeoutMs);
        }
        const report = await run;
        timers.fire(graceMs);
        await waitFor(() => isReaped(pidIn(`${childFile}.hook`)), 'the hook to end');
        await hooks.endAll();

        await waitFor(() => !isAlive(pidIn(childFile)), 'the child to end');
        expect(timers.isLive(timeoutMs)).toBe(false);
        expect(report.happening).toMatchObject(happening);
        expect(logged.slice(0, lines.length)).toEqual([...lines]);
        expect(logged.filter((line) => line.includes('was stopped by'))).toEqual([]);
      },
    );

    it('reports a hook that cannot start once, and logs it once', async () => {
      const report = await runHook([join(folder, 'missing')]);

      expect(report.happening).toEqual({ happened: 'not-started' });
      expect(logged.filter((line) => line.startsWith('hook scan could not start: '))).toHaveLength(
        1,
      );
    });

    it.each([
      ['an exit', 'exit 0', 2_000, 'ended'],
      ['a timeout', sleeping, 300, 'timed-out'],
    ] as const)(
      'judges %s the same when the log throws',
      async (_case, rest, timeoutMs, happened) => {
        const log = () => {
          throw new Error('The log is closed.');
        };
        const timers = manualTimers();
        const childFile = join(folder, 'child.pid');
        pidFiles.push(childFile);
        const hooks = adapter({ log, timer: timers.timer });
        const run = hooks.run(
          runOf([script('hook.sh', withChild(childFile, rest))], { timeoutMs }),
        );
        await waitFor(
          () => existsSync(childFile) && readFileSync(childFile, 'utf8').includes('\n'),
          'the child pid',
        );

        if (happened === 'timed-out') {
          timers.fire(timeoutMs);
        }
        const report = await run;
        timers.fire(graceMs);
        await hooks.endAll();

        await waitFor(() => !isAlive(pidIn(childFile)), 'the child to end');
        expect(timers.isLive(timeoutMs)).toBe(false);
        expect(report.happening.happened).toBe(happened);
      },
    );

    it('logs one passed cap for a hook that floods stdout until it is killed', async () => {
      const pidFile = join(folder, 'hook.pid');
      pidFiles.push(pidFile);
      const timers = manualTimers();
      const hooks = adapter({ timer: timers.timer });
      const hook = script('hook.sh', `echo $$ > '${pidFile}'\ntrap '' TERM\nexec yes`);

      const report = await hooks.run(runOf([hook]));
      timers.fire(graceMs);
      await hooks.endAll();

      await waitFor(() => !isAlive(pidIn(pidFile)), 'the hook to be killed');
      expect(report.happening).toEqual({ happened: 'passed-cap' });
      expect(logged.filter((line) => line.includes('printed more than 128 KiB'))).toHaveLength(1);
    });

    it.each([
      ['a hook that exits', 'exit 0', false],
      ['a hook that ends on SIGTERM at its timeout', `trap 'exit 0' TERM\n${sleeping}`, true],
    ] as const)(
      'sends no signal to the group of %s once the group is gone',
      async (_case, rest, timesOut) => {
        const real = process.kill.bind(process);
        const toGone: string[] = [];
        spyOn(process, 'kill').mockImplementation((pid: number, signal?: string | number) => {
          if (pid < 0 && signal !== 0) {
            try {
              real(pid, 0);
            } catch {
              toGone.push(`${String(signal)} to ${pid}`);
            }
          }
          return real(pid, signal);
        });
        const timers = manualTimers();
        const hooks = adapter({ timer: timers.timer });
        const hookFile = join(folder, 'hook.pid');
        const run = hooks.run(
          runOf([script('hook.sh', `echo $$ > '${hookFile}'\n${rest}`)], { timeoutMs: 1_500 }),
        );
        await waitFor(
          () => existsSync(hookFile) && readFileSync(hookFile, 'utf8').includes('\n'),
          'the hook',
        );

        if (timesOut) {
          timers.fire(1_500);
        }
        await run;
        await waitFor(() => isReaped(pidIn(hookFile)), 'the hook to end');
        await hooks.endAll();
        timers.fire(graceMs);

        expect(toGone).toEqual([]);
      },
    );

    // A child of the hook leaves its group and holds its pipes. The run reads them to their end, so
    // it ends, and logs the stderr it kept, only once it stops reading them.
    const escaping = (escapee: string, closesStdout: boolean) => [
      '/usr/bin/perl',
      '-MPOSIX',
      '-e',
      `if (fork() == 0) { POSIX::setsid(); ${closesStdout ? 'close STDOUT; ' : ''}$| = 1; print STDERR "x\\n"; open(F, ">", "${escapee}"); print F "$$\\n"; close F; sleep 8; exit 0 } sleep 30`,
    ];

    it('ends a run whose escaped child holds stderr at the end of its grace, logging what it kept', async () => {
      const escapee = join(folder, 'escapee.pid');
      pidFiles.push(escapee);
      const timers = manualTimers();
      const hooks = adapter({ timer: timers.timer });
      const run = hooks.run(runOf(escaping(escapee, true), { timeoutMs: 1_500 }));
      await waitFor(
        () => existsSync(escapee) && readFileSync(escapee, 'utf8').includes('\n'),
        'the escapee',
      );

      timers.fire(1_500);
      const report = await run;
      timers.fire(graceMs);

      await waitFor(() => logged.includes('hook scan: x'), 'the run to end');
      expect(report.happening).toEqual({ happened: 'timed-out', afterMs: 1_500 });
      expect(isAlive(pidIn(escapee))).toBe(true);
    });

    it("ends a run whose escaped child holds both pipes at the daemon's stop", async () => {
      const escapee = join(folder, 'escapee.pid');
      pidFiles.push(escapee);
      const hooks = adapter();
      const run = hooks.run(runOf(escaping(escapee, false), { timeoutMs: 5_000 }));
      await waitFor(
        () => existsSync(escapee) && readFileSync(escapee, 'utf8').includes('\n'),
        'the escapee',
      );
      let hasEnded = false;

      const ended = hooks.endAll().then(() => {
        hasEnded = true;
      });

      await waitFor(() => hasEnded, 'every run to end');
      await ended;
      expect((await run).happening).toMatchObject({ happened: 'ended' });
      expect(isAlive(pidIn(escapee))).toBe(true);
    });

    it('logs no SIGKILL at the end of the grace for a hook its SIGTERM killed', async () => {
      const hookFile = join(folder, 'hook.pid');
      const timers = manualTimers();
      const hooks = adapter({ timer: timers.timer });
      const run = hooks.run(
        runOf(
          [
            script(
              'hook.sh',
              `echo $$ > '${hookFile}'\n${'i=0\nwhile [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done'}`,
            ),
          ],
          { timeoutMs: 1_500 },
        ),
      );
      await waitFor(
        () => existsSync(hookFile) && readFileSync(hookFile, 'utf8').includes('\n'),
        'the hook',
      );

      timers.fire(1_500);
      await run;
      await waitFor(() => isReaped(pidIn(hookFile)), 'the hook to die of SIGTERM');
      timers.fire(graceMs);
      await hooks.endAll();

      expect(logged.filter((line) => line.includes('SIGKILL'))).toEqual([]);
    });

    it('starts no hook once the daemon stops, reporting it could not start', async () => {
      const marker = join(folder, 'ran');
      const hooks = adapter();
      await hooks.endAll();

      const report = await hooks.run(runOf([script('hook.sh', `touch '${marker}'\nexit 0`)]));

      expect(report.happening).toEqual({ happened: 'not-started' });
      expect(existsSync(marker)).toBe(false);
      expect(logged).toEqual(['hook scan did not start: the daemon is stopping']);
    });

    it('ends every hook group still running when the daemon stops', async () => {
      const childFile = join(folder, 'child.pid');
      pidFiles.push(childFile);
      const hooks = adapter();
      const run = hooks.run(
        runOf([script('hook.sh', withChild(childFile, `trap '' TERM\n${sleeping}`))], {
          timeoutMs: 5_000,
        }),
      );
      await waitFor(
        () => existsSync(childFile) && readFileSync(childFile, 'utf8').includes('\n'),
        'the child pid',
      );

      await hooks.endAll();

      await waitFor(() => !isAlive(pidIn(childFile)), 'the child to end');
      expect((await run).happening).toMatchObject({
        happened: 'ended',
        ending: { signal: 'SIGKILL' },
      });
      expect(logged.filter((line) => line.includes('was stopped by'))).toEqual([]);
    });
  });

  describe('its memory', () => {
    it('keeps 8,192 bytes of a stderr flood, which is never a passed cap', async () => {
      const timers = manualTimers();
      const hook = script('hook.sh', 'head -c 4000000 /dev/zero >&2\nexit 0');

      const report = await adapter({ timer: timers.timer }).run(runOf([hook]));

      expect(report.happening).toMatchObject({ happened: 'ended', stderr: '\0'.repeat(8_192) });
    });
  });

  describe('every line it logs', () => {
    const canary = ['log', 'canary', '7311'].join('-');
    const hostile = `x\ny\rz\u001b[2K\u202e${canary}`;
    const printed = `printf '%s' '${hostile}' >&2\nexit 0`;
    const sleeping = 'i=0\nwhile [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done';
    const hostileLines = ['hook scan: x', 'hook scan: y', `hook scan: z [2K ${canary}`];

    it.each([
      [
        'a deliver hook stderr',
        'deliver',
        () => [script('hook.sh', printed)],
        false,
        (lines: string[]) => expect(lines).toEqual(hostileLines),
      ],
      [
        'a send hook stderr',
        'send',
        () => [script('hook.sh', printed)],
        false,
        (lines: string[]) => {
          expect(lines).toHaveLength(1);
          expect(lines[0]).toMatch(/^hook scan wrote \d+ bytes to stderr$/);
          expect(lines.join(' ')).not.toContain(canary);
        },
      ],
      [
        'a hook that cannot start',
        'deliver',
        () => [join(folder, hostile)],
        false,
        (lines: string[]) => {
          expect(lines).toHaveLength(1);
          expect(lines[0]).toStartWith('hook scan could not start: ');
          expect(lines[0]).toContain(`z [2K ${canary}`);
        },
      ],
      [
        'a timeout',
        'deliver',
        () => [script('hook.sh', sleeping)],
        true,
        (lines: string[]) => expect(lines[0]).toBe('hook scan timed out after 300 ms'),
      ],
      [
        'a passed cap',
        'deliver',
        () => [script('hook.sh', `head -c 200000 /dev/zero | tr '\\0' ' '\n${sleeping}`)],
        false,
        (lines: string[]) =>
          expect(lines[0]).toBe('hook scan printed more than 128 KiB, so it was stopped'),
      ],
      [
        'a signal',
        'deliver',
        () => [script('hook.sh', 'kill -SEGV $$')],
        false,
        (lines: string[]) => expect(lines).toEqual(['hook scan was stopped by SIGSEGV']),
      ],
    ] as const)(
      'logs %s on its own lines, with no line break, control or format character',
      async (_case, point, runOfCase, timesOut, ownLines) => {
        const timers = manualTimers();
        const hooks = adapter({ timer: timers.timer });

        const run = hooks.run(runOf([...runOfCase()], { point, timeoutMs: 300 }));
        if (timesOut) {
          timers.fire(300);
        }
        await run;
        timers.fire(graceMs);
        await hooks.endAll();

        ownLines(logged.filter((line) => !line.includes('killed with SIGKILL')));
        for (const line of logged) {
          expect(line).toStartWith('hook scan');
          expect(line).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
        }
      },
    );
  });

  describe('at an audit point', () => {
    const event: AuditEventDto = {
      id: 'msg_aaaaaaaaaaaaaaaaaaaa',
      kind: 'note',
      from: 'lead',
      to: 'builder',
      conversation: 'msg_aaaaaaaaaaaaaaaaaaaa',
      sent_at: '2026-12-13T10:00:00.000Z',
      state: 'held',
      hook: 'review',
      reason: 'Check it.',
    };
    const auditRun = (run: string[]): CommandHookRun => ({
      hook: { name: HookName.parse('audit').getOrThrow(), point: 'held', run, timeoutMs: 2_000 },
      event,
    });

    it("reads the event on stdin, with RIPPLE_ON its audit point and no agent's token", async () => {
      const stdinFile = join(folder, 'stdin');
      const environmentFile = join(folder, 'environment');
      const hook = script(
        'hook.sh',
        `cat > '${stdinFile}'\n/usr/bin/env -0 > '${environmentFile}'`,
      );
      process.env.RIPPLE_TOKEN = ['rpl', 'agent', 'token'].join('_');

      const report = await adapter()
        .run(auditRun([hook]))
        .finally(() => {
          delete process.env.RIPPLE_TOKEN;
        });

      expect(report.happening).toMatchObject({ happened: 'ended', ending: { status: 0 } });
      expect(JSON.parse(readFileSync(stdinFile, 'utf8'))).toEqual({
        ripple: '9.9.9',
        hook: 'audit',
        on: 'held',
        message: event,
      });
      const environment = readFileSync(environmentFile, 'utf8').split('\0');
      expect(environment).toContain('RIPPLE_ON=held');
      expect(environment).toContain('RIPPLE_HOOK=audit');
      expect(environment.some((entry) => entry.startsWith('RIPPLE_TOKEN='))).toBe(false);
    });

    it('logs its stderr prefixed with its name, its control characters made spaces', async () => {
      const hook = script('hook.sh', 'printf "\\033[31mred\\rback\\n" >&2\nexit 0');

      await adapter().run(auditRun([hook]));

      expect(logged).toEqual(['hook audit:  [31mred', 'hook audit: back']);
    });
  });
});

// At most `slots` hook processes run at once: a run over it waits for a slot, within its own
// timeout. Each fixture appends start and end to one journal and waits for its own go file, so the
// test decides when each ends and reads, after all of them, how many ran at once.
describe('Command hooks over their slots', () => {
  const journal = () => join(folder, 'journal');
  const gated = (name: string) =>
    script(
      `${name}.sh`,
      `echo start >> '${journal()}'\ntrap "echo end >> '${journal()}'; exit 143" TERM\ni=0\nwhile [ ! -e '${join(folder, `go-${name}`)}' ] && [ $i -lt 200 ]; do sleep 0.02; i=$((i+1)); done\necho end >> '${journal()}'`,
    );
  const go = (name: string) => writeFileSync(join(folder, `go-${name}`), '');
  const started = () =>
    existsSync(journal())
      ? readFileSync(journal(), 'utf8')
          .split('\n')
          .filter((line) => line === 'start').length
      : 0;
  // The most runs the journal shows at once.
  const mostAtOnce = () =>
    readFileSync(journal(), 'utf8')
      .split('\n')
      .reduce(
        ({ now, most }, line) => {
          const next = now + (line === 'start' ? 1 : line === 'end' ? -1 : 0);
          return { now: next, most: Math.max(most, next) };
        },
        { now: 0, most: 0 },
      ).most;

  it('starts a waiting run once a slot frees, never more than the slots at once', async () => {
    const hooks = adapter({ slots: 2 });
    const runs = ['one', 'two', 'three'].map((name) => hooks.run(runOf([gated(name)])));
    await waitFor(() => started() === 2, 'two runs to start');
    const startedWhileFull = started();

    go('one');
    await waitFor(() => started() === 3, 'the third run to start');
    go('two');
    go('three');
    const reports = await Promise.all(runs);

    expect(startedWhileFull).toBe(2);
    expect(reports.map((report) => report.happening)).toEqual([
      expect.objectContaining({ happened: 'ended' }),
      expect.objectContaining({ happened: 'ended' }),
      expect.objectContaining({ happened: 'ended' }),
    ]);
    expect(mostAtOnce()).toBe(2);
  });

  it('times out a run whose timeout passes while it waits, spawning nothing', async () => {
    const timers = manualTimers();
    const hooks = adapter({ slots: 1, timer: timers.timer, now: () => 0 });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 2_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const waiting = hooks.run(runOf([gated('two')], { timeoutMs: 1_500 }));

    timers.fire(1_500);
    const report = await waiting;
    go('one');
    await first;

    expect(report.happening).toEqual({ happened: 'timed-out', afterMs: 1_500 });
    expect(started()).toBe(1);
    expect(logged).toContain('hook scan timed out after 1500 ms waiting for one of 1 slots');
  });

  it('gives a run that waited only what is left of its timeout', async () => {
    const timers = manualTimers();
    let clock = 0;
    const hooks = adapter({ slots: 1, timer: timers.timer, now: () => clock });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const waiting = hooks.run(runOf([gated('two')], { timeoutMs: 1_500 }));

    clock = 400;
    go('one');
    await first;
    await waitFor(() => started() === 2, 'the waiting run to start');
    const leftIsLive = timers.isLive(1_100);
    timers.fire(1_100);
    const report = await waiting;
    timers.fire(graceMs);

    expect(leftIsLive).toBe(true);
    expect(report.happening).toEqual({ happened: 'timed-out', afterMs: 1_500 });
  });

  it('gives a slot freed after a waiting run timed out to the next run, not to the run that left', async () => {
    const timers = manualTimers();
    const hooks = adapter({ slots: 1, timer: timers.timer, now: () => 0 });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const left = hooks.run(runOf([gated('two')], { timeoutMs: 1_000 }));
    timers.fire(1_000);
    await left;

    go('one');
    await first;
    const third = hooks.run(runOf([gated('three')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 2, 'the next run to start');
    go('three');
    const report = await third;

    expect(report.happening).toMatchObject({ happened: 'ended' });
  });

  it('times out a run whose timeout passed by the time its slot frees, spawning nothing', async () => {
    const timers = manualTimers();
    let clock = 0;
    const hooks = adapter({ slots: 1, timer: timers.timer, now: () => clock });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const late = hooks.run(runOf([gated('two')], { timeoutMs: 1_500 }));

    clock = 2_000;
    go('one');
    await first;
    const report = await late;

    expect(report.happening).toEqual({ happened: 'timed-out', afterMs: 1_500 });
    expect(started()).toBe(1);
  });

  it('spawns nothing for a run handed a slot just as the daemon stops', async () => {
    let reads = 0;
    let hooks: BunCommandHooks | undefined;
    let stopping: Promise<void> | undefined;
    // The clock is read twice by a run that waits: when it starts waiting, and in waitForSlot right
    // after its promise resolves with the handed-over slot. That second read is the hand-over.
    hooks = adapter({
      slots: 1,
      now: () => {
        reads += 1;
        if (reads === 2) {
          stopping = hooks?.endAll();
        }
        return 0;
      },
    });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const handedOver = hooks.run(runOf([gated('two')], { timeoutMs: 5_000 }));

    go('one');
    await first;
    const report = await handedOver;
    await stopping;

    expect(report.happening).toEqual({ happened: 'not-started' });
    expect(started()).toBe(1);
  });

  it('keeps the other waiting runs in line when one of them times out', async () => {
    const timers = manualTimers();
    const hooks = adapter({ slots: 1, timer: timers.timer, now: () => 0 });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const leaving = hooks.run(runOf([gated('leaving')], { timeoutMs: 1_000 }));
    const staying = hooks.run(runOf([gated('staying')], { timeoutMs: 4_000 }));

    timers.fire(1_000);
    await leaving;
    go('one');
    await first;
    await waitFor(() => started() === 2, 'the run still waiting to start');
    go('staying');
    const report = await staying;

    expect(report.happening).toMatchObject({ happened: 'ended' });
  });

  it('gives back no slot for a run that timed out while it waited, so the cap holds', async () => {
    const timers = manualTimers();
    const hooks = adapter({ slots: 1, timer: timers.timer, now: () => 0 });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const leaving = hooks.run(runOf([gated('leaving')], { timeoutMs: 1_000 }));
    timers.fire(1_000);
    await leaving;

    const later = hooks.run(runOf([gated('later')], { timeoutMs: 4_000 }));
    go('one');
    await first;
    await waitFor(() => started() === 2, 'the later run to start');
    go('later');
    await later;

    expect(mostAtOnce()).toBe(1);
  });

  it('ends every waiting run when the daemon stops, spawning nothing', async () => {
    const hooks = adapter({ slots: 1 });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const waiting = hooks.run(runOf([gated('two')], { timeoutMs: 5_000 }));

    await hooks.endAll();
    const report = await waiting;
    await first;

    expect(report.happening).toEqual({ happened: 'not-started' });
    expect(started()).toBe(1);
    expect(logged).toContain('hook scan did not start: the daemon is stopping');
  });

  it('gives the slot of a run that timed out to one waiting run only', async () => {
    const timers = manualTimers();
    const hooks = adapter({ slots: 1, timer: timers.timer, now: () => 0 });
    const first = hooks.run(runOf([gated('one')], { timeoutMs: 1_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    const second = hooks.run(runOf([gated('two')], { timeoutMs: 3_000 }));
    const third = hooks.run(runOf([gated('three')], { timeoutMs: 4_000 }));

    timers.fire(1_000);
    await first;
    await waitFor(() => started() === 2, 'one waiting run to start');
    go('two');
    await second;
    await waitFor(() => started() === 3, 'the last run to start');
    go('three');
    await third;

    expect(mostAtOnce()).toBe(1);
  });

  it('frees the slot of a run that could not start, once', async () => {
    const hooks = adapter({ slots: 1 });

    const failed = await hooks.run(runOf([join(folder, 'missing')]));
    const runs = ['one', 'two'].map((name) => hooks.run(runOf([gated(name)])));
    await waitFor(() => started() === 1, 'one run to start');
    go('one');
    await waitFor(() => started() === 2, 'the other run to start');
    go('two');
    await Promise.all(runs);

    expect(failed.happening).toEqual({ happened: 'not-started' });
    expect(mostAtOnce()).toBe(1);
  });

  // The invariant of the slots: every slot taken is given back exactly once, whatever ends its
  // run. With one slot and timers the test fires itself, a later run starts only if the slot came
  // back, since nothing else would free it: each row ends with one, and it must start and end.
  type Ending = (
    hooks: BunCommandHooks,
    timers: ReturnType<typeof manualTimers>,
    setClock: (ms: number) => void,
  ) => Promise<unknown>;
  const holdThenEnd = async (
    hooks: BunCommandHooks,
    ending: (first: Promise<unknown>) => Promise<unknown>,
  ) => {
    const first = hooks.run(runOf([gated('first')], { timeoutMs: 5_000 }));
    await waitFor(() => started() === 1, 'the first run to start');
    return ending(first);
  };
  const endings: [string, Ending][] = [
    [
      'an exit',
      (hooks) =>
        holdThenEnd(hooks, (first) => {
          go('first');
          return first;
        }),
    ],
    [
      'a timeout kill',
      (hooks, timers) =>
        holdThenEnd(hooks, (first) => {
          timers.fire(5_000);
          timers.fire(graceMs);
          return first.then(() => waitFor(() => !isAnyRunning(hooks), 'the killed run to end'));
        }),
    ],
    [
      'a timeout while waiting',
      (hooks, timers) =>
        holdThenEnd(hooks, async (first) => {
          const waiting = hooks.run(runOf([gated('waiting')], { timeoutMs: 1_000 }));
          timers.fire(1_000);
          await waiting;
          go('first');
          await first;
        }),
    ],
    ...[1_501, 1_500].map((clockAtHandOver): [string, Ending] => [
      `a slot handed over ${clockAtHandOver - 1_500} ms past the deadline`,
      (hooks, _timers, setClock) =>
        holdThenEnd(hooks, async (first) => {
          const late = hooks.run(runOf([gated('late')], { timeoutMs: 1_500 }));
          setClock(clockAtHandOver);
          go('first');
          await first;
          const report = await late;
          // At or past its deadline, the run handed the slot fails as a timeout and spawns nothing.
          expect(report.happening).toEqual({ happened: 'timed-out', afterMs: 1_500 });
          expect(started()).toBe(1);
        }),
    ]),
    ['a spawn failure', (hooks) => hooks.run(runOf([join(folder, 'missing')]))],
    [
      'a passed stdout cap',
      (hooks, timers) => {
        const flooding = hooks.run(
          runOf([script('flood.sh', "head -c 131073 /dev/zero | tr '\\0' ' '\nsleep 2")]),
        );
        return flooding.then(() => {
          timers.fire(graceMs);
          return waitFor(() => !isAnyRunning(hooks), 'the flooding run to end');
        });
      },
    ],
  ];
  const isAnyRunning = (hooks: BunCommandHooks) =>
    (hooks as unknown as { running: Map<unknown, unknown> }).running.size > 0;

  it.each(endings)(
    'gives the slot back once after %s, so a later run starts and ends',
    async (_ending, end) => {
      const timers = manualTimers();
      let clock = 0;
      const hooks = adapter({ slots: 1, timer: timers.timer, now: () => clock });
      await end(hooks, timers, (ms) => {
        clock = ms;
      });
      const startedBefore = started();

      const later = hooks.run(runOf([gated('later')], { timeoutMs: 5_000 }));
      await waitFor(() => started() === startedBefore + 1, 'the later run to start');
      go('later');
      const report = await later;

      expect(report.happening).toMatchObject({ happened: 'ended' });
    },
  );
});
