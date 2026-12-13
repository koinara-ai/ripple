import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Subprocess } from 'bun';
import { HerdrServer } from '../herdr';
import { LiveProcesses } from '../live-processes';

// A stand-in for the herdr CLI. Marker files in its folder decide what it does: `socket` makes the
// server listen, `hang-stop` makes `herdr server stop` never answer. The server records its pid and
// HOME, every `server stop` is counted, and `pane process-info` names the groups in shell.pid and
// agent.pid. The server writes its pid last, and `workspace` answers only once it has: a loaded host
// otherwise reaches the start deadline before the server says why it has no socket (#461). Every
// process it starts ends on its own within 30 s.
const fakeHerdr = `#!/bin/sh
here=$(dirname "$0")
case "$1" in
  server)
    case "$2" in
      stop) echo stop >> "$here/stops"; [ -f "$here/hang-stop" ] && { sleep 30; :; }; exit 0 ;;
      *) echo 'no socket for you' >&2; echo "$HOME" > "$here/home"; echo $$ > "$here/server.pid"; sleep 30; : ;;
    esac ;;
  workspace) [ -f "$here/socket" ] && exit 0; n=0; while [ ! -s "$here/server.pid" ] && [ $n -lt 300 ]; do sleep 0.1; n=$((n+1)); done; exit 1 ;;
  agent) exit 0 ;;
  pane) printf '{"result":{"process_info":{"shell_pid":%s,"foreground_process_group_id":%s},"type":"pane_process_info"}}\\n' "$(cat "$here/shell.pid")" "$(cat "$here/agent.pid")" ;;
  *) exit 1 ;;
esac
`;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const withinDeadline = (work: Promise<unknown>) =>
  Promise.race([work.then(() => true), Bun.sleep(2_000).then(() => false)]);

const settle = async (check: () => boolean | Promise<boolean>) => {
  const deadline = Date.now() + 2_000;
  while (!(await check()) && Date.now() < deadline) {
    await Bun.sleep(20);
  }
  return check();
};

describe('A Herdr server', () => {
  let folder = '';
  let binary = '';
  let started: Subprocess[] = [];
  const quick = { socketTimeoutMilliseconds: 300, graceMilliseconds: 200 };
  const read = async (file: string) => (await readFile(join(folder, file), 'utf8')).trim();

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-fake-herdr-'));
    binary = join(folder, 'herdr');
    await writeFile(binary, fakeHerdr, { mode: 0o755 });
    started = [];
  });
  afterEach(async () => {
    const server = Number(await read('server.pid').catch(() => '0'));
    if (server > 1 && alive(server)) {
      process.kill(server, 'SIGKILL');
    }
    for (const child of started) {
      child.kill('SIGKILL');
    }
    const home = await read('home').catch(() => '');
    if (home !== '') {
      await rm(home, { recursive: true, force: true });
    }
    await rm(folder, { recursive: true, force: true });
  });

  it('fails to start when its socket never opens, and is stopped with no HOME left', async () => {
    const live = new LiveProcesses();

    const failure = await HerdrServer.start({ binary, live, ...quick }).catch(
      (error: Error) => error.message,
    );
    await withinDeadline(live.stopAll());

    expect({
      failure,
      server: await settle(async () => !alive(Number(await read('server.pid')))),
      home: existsSync(await read('home')),
    }).toEqual({
      failure: expect.stringContaining('no socket for you'),
      server: true,
      home: false,
    });
  });

  it('is stopped, with no HOME left, when its run is interrupted while it starts', async () => {
    const live = new LiveProcesses();
    const starting = HerdrServer.start({
      binary,
      live,
      socketTimeoutMilliseconds: 10_000,
      graceMilliseconds: 200,
    }).catch((error: Error) => error.message);
    await settle(() => existsSync(join(folder, 'server.pid')));

    const stopped = await withinDeadline(live.stopAll());

    expect({
      stopped,
      failure: await starting,
      server: await settle(async () => !alive(Number(await read('server.pid')))),
      home: existsSync(await read('home')),
    }).toEqual({
      stopped: true,
      failure: 'the run stopped while the Herdr server was starting',
      server: true,
      home: false,
    });
  });

  it("ends every pane's process group it recorded, even when herdr server stop never answers", async () => {
    await writeFile(join(folder, 'socket'), '');
    await writeFile(join(folder, 'hang-stop'), '');
    const shell = Bun.spawn(['sleep', '5'], { detached: true });
    const agent = Bun.spawn(['sleep', '5'], { detached: true });
    started.push(shell, agent);
    await writeFile(join(folder, 'shell.pid'), String(shell.pid));
    await writeFile(join(folder, 'agent.pid'), String(agent.pid));
    const server = await HerdrServer.start({ binary, live: new LiveProcesses(), ...quick });
    await server.startAgent({ name: 'builder', kind: 'opencode', pane: 'w1:p2', args: [] });

    const stopped = await withinDeadline(server.stop());

    expect({
      stopped,
      shell: await settle(() => !alive(shell.pid)),
      agent: await settle(() => !alive(agent.pid)),
    }).toEqual({ stopped: true, shell: true, agent: true });
  });

  it('stops once, however many callers ask', async () => {
    await writeFile(join(folder, 'socket'), '');
    const live = new LiveProcesses();
    const server = await HerdrServer.start({ binary, live, ...quick });

    await withinDeadline(Promise.all([server.stop(), server.stop(), live.stopAll()]));

    expect(await read('stops')).toBe('stop');
  });
});
