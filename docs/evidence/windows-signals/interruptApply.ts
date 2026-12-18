// The #15 run (see README.md): interrupts `ripple apply` mid-step on Windows and records what each interrupt does.
// Usage: bun interruptApply.ts <path to ripple.exe> <scratch folder>
import { dlopen, ptr } from 'bun:ffi';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [ripple = '', scratch = ''] = process.argv.slice(2);
const holdMs = 4000;
// AllocConsole may point the standard handles at the new console, so the record goes to a file.
const log = (text: string) => appendFile(join(scratch, 'results.txt'), `${text}\n`);

const kernel32 = dlopen('kernel32.dll', {
  FreeConsole: { args: [], returns: 'i32' },
  AllocConsole: { args: [], returns: 'i32' },
  GetConsoleProcessList: { args: ['ptr', 'u32'], returns: 'u32' },
}).symbols;

const read = async (stream: ReadableStream<Uint8Array>) => new Response(stream).text();

// The daemon starts before this process takes a console of its own, so no console event reaches it.
const data = join(scratch, 'data');
const daemonPort = 7481;
const daemon = Bun.spawn([ripple, 'serve', '--port', String(daemonPort), '--data-dir', data], {
  stdout: 'pipe',
  stderr: 'pipe',
});
await Bun.sleep(3000);

await log(`daemon pid ${daemon.pid}`);
// Each apply gets a console of its own: this process allocates one, starts apply on it, and leaves
// it before the event is sent, so only apply and the sender are on it.
await log(`FreeConsole: ${kernel32.FreeConsole()}`);

// A proxy in front of the daemon that holds each POST, so an interrupt lands while a step is under way.
let firstPost: () => void = () => undefined;
const proxy = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: async (request) => {
    const url = new URL(request.url);
    const body = request.method === 'GET' ? undefined : await request.arrayBuffer();
    await log(`proxy: ${request.method} ${url.pathname}`);
    if (request.method === 'POST') {
      firstPost();
      await Bun.sleep(holdMs);
    }
    const answer = await fetch(`http://127.0.0.1:${daemonPort}${url.pathname}${url.search}`, {
      method: request.method,
      headers: request.headers,
      body,
      proxy: false,
      keepalive: false,
      verbose: false,
    });
    return new Response(await answer.arrayBuffer(), {
      status: answer.status,
      headers: answer.headers,
    });
  },
});

const consoleProcesses = () => {
  const ids = new Uint32Array(64);
  const count = kernel32.GetConsoleProcessList(ptr(ids), ids.length);
  return [...ids.subarray(0, count)];
};

type Interrupt = { name: string; send: (pid: number, child: Bun.Subprocess) => string };
const consoleEvent = (event: number) => (pid: number) => {
  const run = Bun.spawnSync([
    process.execPath,
    join(import.meta.dir, 'sendConsoleEvent.ts'),
    String(pid),
    String(event),
  ]);
  return `sender exit ${run.exitCode}: ${run.stdout.toString().trim()} ${run.stderr.toString().trim()}`;
};
const interrupts: Interrupt[] = [
  { name: 'none', send: () => 'nothing sent' },
  { name: 'ctrl-c', send: consoleEvent(0) },
  { name: 'ctrl-break', send: consoleEvent(1) },
  {
    name: 'taskkill',
    send: (pid) => {
      const run = Bun.spawnSync(['taskkill', '/PID', String(pid)]);
      return `taskkill /PID: exit ${run.exitCode}, ${run.stdout.toString().trim()} ${run.stderr.toString().trim()}`;
    },
  },
  {
    name: 'kill-sigint',
    send: (_pid, child) => {
      child.kill('SIGINT');
      return "subprocess.kill('SIGINT')";
    },
  },
  {
    name: 'kill-sigterm',
    send: (_pid, child) => {
      child.kill('SIGTERM');
      return "subprocess.kill('SIGTERM')";
    },
  },
  {
    name: 'taskkill-force',
    send: (pid) => {
      const run = Bun.spawnSync(['taskkill', '/F', '/PID', String(pid)]);
      return `taskkill /F /PID: exit ${run.exitCode}, ${run.stdout.toString().trim()}`;
    },
  },
];

// apply sends the operator token only to the port recorded beside it, so it reads a copy that names
// the proxy's port.
const applyData = join(scratch, 'apply-data');
await mkdir(applyData, { recursive: true });
const [operatorToken] = (await readFile(join(data, 'operator.token'), 'utf8')).split('\n');
await writeFile(join(applyData, 'operator.token'), `${operatorToken}\n${proxy.port}\n`);
const environment = {
  ...process.env,
  RIPPLE_DATA_DIR: applyData,
  RIPPLE_PORT: String(proxy.port),
};

for (const { name, send } of interrupts) {
  const folder = join(scratch, name);
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, 'ripple.toml'),
    [1, 2]
      .map((n) =>
        [
          '[[agent]]',
          `name = "${name}-${n}"`,
          'harness = "claude-code"',
          `mcp_config = "${name}-${n}.mcp.json"`,
        ].join('\n'),
      )
      .join('\n\n')
      .replace(/^/, 'version = 1\n\n'),
  );
  const posted = new Promise<void>((resolve) => {
    firstPost = resolve;
  });
  const allocated = kernel32.AllocConsole();
  const child = Bun.spawn([ripple, 'apply'], {
    cwd: folder,
    env: environment,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const output = Promise.all([read(child.stdout), read(child.stderr)]);
  await log(`--- ${name}: apply started, pid ${child.pid}`);
  await Promise.race([posted, child.exited, Bun.sleep(20_000)]);
  await Bun.sleep(500);
  const onConsole = consoleProcesses().includes(child.pid);
  const freed = kernel32.FreeConsole();
  const sent = send(child.pid, child);
  const timedOut = await Promise.race([
    child.exited.then(() => false),
    Bun.sleep(30_000).then(() => true),
  ]);
  if (timedOut) {
    child.kill();
  }
  const [stdout, stderr] = await output;
  const files = await Promise.all(
    [1, 2].map((n) =>
      readFile(join(folder, `${name}-${n}.mcp.json`), 'utf8').then(
        () => 'written',
        () => 'missing',
      ),
    ),
  );
  const listed = Bun.spawnSync([ripple, 'agent', 'list'], {
    env: { ...environment, RIPPLE_DATA_DIR: data, RIPPLE_PORT: String(daemonPort) },
  });
  const registered = listed.stdout
    .toString()
    .split('\n')
    .filter((line) => line.includes(`${name}-`))
    .join(' | ');
  await log(
    [
      `=== ${name}`,
      `AllocConsole ${allocated}, apply on that console: ${onConsole}, FreeConsole ${freed}`,
      `sent: ${sent}`,
      `exit code: ${await child.exited}${timedOut ? ' (did not stop within 30 s; killed)' : ''}`,
      `stdout: ${JSON.stringify(stdout)}`,
      `stderr: ${JSON.stringify(stderr)}`,
      `mcp files: ${files.join(', ')}`,
      `registered: ${registered || 'none'}`,
    ].join('\n'),
  );
}

proxy.stop(true);
daemon.kill();
await log(`daemon stderr: ${JSON.stringify(await read(daemon.stderr))}`);
process.exit(0);
