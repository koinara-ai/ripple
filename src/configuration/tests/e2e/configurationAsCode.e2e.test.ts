import { afterAll, afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test';
import {
  access,
  chmod,
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  connectAgent,
  e2eTimeoutMs,
  operatorEnvironment,
  type RunningDaemon,
  readOnceSettled,
  removeDataDirectory,
  runRipple,
  settleDeadlineMs,
  spawnRipple,
  startDaemon,
} from '@/shared/tests/e2e/daemonProcess';
import { fetchDirectly } from '@/shared/tests/e2e/fetchDirectly';
import { skillText } from '@/skill/infrastructure/skillText';
import { startScriptedClaudeCodeInbox } from '@/wake/tests/fakes/ScriptedClaudeCodeInbox';
import { startScriptedHerdr } from '@/wake/tests/fakes/ScriptedHerdr';
import { version } from '../../../../package.json' with { type: 'json' };

setDefaultTimeout(e2eTimeoutMs);

const team = [
  'version = 1',
  '',
  '[[agent]]',
  'name = "coordinator"',
  'harness = "claude-code"',
  'mcp_config = ".ripple/coordinator.mcp.json"',
  '',
  '[[agent]]',
  'name = "builder-1"',
  'harness = "opencode"',
  'mcp_config = "app/opencode.json"',
  '',
  '[skill]',
  'install = ["skills"]',
  '',
].join('\n');

const freePort = () => {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const port = probe.port ?? 0;
  probe.stop(true);
  return port;
};

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

const tokenOf = (header: string) => header.replace('Bearer ', '');

const tokenInClaudeCode = async (path: string) =>
  tokenOf((await readJson(path)).mcpServers.ripple.headers.Authorization);

// Answers the next read of a named pipe with this text. Before the text goes in, while the reader
// waits on it, `meanwhile` runs.
const feedPipe = async (
  path: string,
  text: string,
  meanwhile: () => Promise<void> = async () => {},
) => {
  const pipe = await open(path, 'w');
  await meanwhile();
  await pipe.writeFile(text);
  await pipe.close();
};

const statusOf = async (daemon: RunningDaemon, token: string) =>
  (
    await fetchDirectly(daemon.mcpUrl, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: '{}',
    })
  ).status;

// Waits, for at most two seconds, until the daemon refuses a token: by then it has rotated it.
const untilRefused = async (daemon: RunningDaemon, token: string) => {
  const refused = (status: number) => status === 401;
  if (!refused(await readOnceSettled(() => statusOf(daemon, token), refused, settleDeadlineMs))) {
    throw new Error('the daemon still accepts the old token after 2 s');
  }
};

const whoIs = async (daemon: RunningDaemon, token: string) => {
  const client = await connectAgent(daemon, token, 'modern');
  const result = await client.callTool({ name: 'agents', arguments: {} });
  await client.close();
  return (result.structuredContent as { you: string }).you;
};

// Every run gets a HOME of its own, so nothing here can touch the user's own skill folders.
describe('Configuration as code', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ripple-as-code-'));
  });

  afterEach(async () => {
    await Promise.all(
      ['.ripple', 'locked'].map((restored) =>
        chmod(join(folder, restored), 0o700).catch(() => undefined),
      ),
    );
    await rm(folder, { recursive: true, force: true });
  });

  const ripple = (
    args: string[],
    environment: Record<string, string> = {},
    workingDirectory?: string,
  ) => runRipple(args, { HOME: folder, ...environment }, workingDirectory);

  it('checks a configuration file, naming the line of every error', async () => {
    const valid = join(folder, 'ripple.toml');
    const invalid = join(folder, 'broken.toml');
    await writeFile(valid, 'version = 1\n');
    await writeFile(invalid, 'version = 1\n\n[[agent]]\nname = "builder-1"\nharness = "codex"\n');

    const results = [
      await ripple(['config', 'check', '--config', valid]),
      await ripple(['config', 'check', '--config', invalid]),
    ];

    expect(results).toEqual([
      { stdout: `${valid} is valid.\n`, stderr: '', exitCode: 0 },
      {
        stdout: '',
        stderr: [
          `${invalid}:3: Missing key agent[0].mcp_config.`,
          `${invalid}:5: agent[0].harness must be "claude-code", "opencode", "omp" or "plugin".`,
          '',
        ].join('\n'),
        exitCode: 1,
      },
    ]);
  });

  describe('against a running daemon', () => {
    let daemon: RunningDaemon;
    let configurationPath: string;
    // Every apply a test starts, ended after it whatever it asserted.
    const started: ReturnType<typeof spawnRipple>[] = [];
    const startApply = (...args: string[]) => {
      const command = spawnRipple(['apply', '--config', configurationPath, ...args], {
        HOME: folder,
        ...operatorEnvironment(daemon),
      });
      started.push(command);
      return command;
    };
    // The result of an apply, or after settleDeadlineMs one that says it still runs: an apply
    // blocked on a named pipe then fails its assertion, within the e2e timeout.
    const settled = (command: ReturnType<typeof spawnRipple>) =>
      Promise.race([
        command.result,
        Bun.sleep(settleDeadlineMs).then(() => ({
          stdout: '',
          stderr: `still running after ${settleDeadlineMs} ms`,
          exitCode: -1,
        })),
      ]);
    const apply = (...args: string[]) => settled(startApply(...args));

    beforeEach(async () => {
      daemon = await startDaemon();
      configurationPath = join(folder, 'ripple.toml');
      await writeFile(configurationPath, team);
    });

    afterEach(async () => {
      for (const command of started.splice(0)) {
        command.child.kill('SIGKILL');
        await command.result;
      }
      await daemon.stop();
      await removeDataDirectory(daemon.dataDirectory);
    });

    it('refuses a file whose hooks break a rule as config check and serve do, acting on none', async () => {
      await writeFile(
        configurationPath,
        [
          team,
          '[[hook]]',
          'name = "outside"',
          'decide = "refuse"',
          'reason = "No."',
          '',
          '[[hook]]',
          'name = "wait"',
          'on = "send"',
          'decide = "hold"',
          'reason = "Check it."',
          '',
        ].join('\n'),
      );
      const refusal = [
        `${configurationPath}:16: hook[0].on is missing: name the hook point, send, deliver or an audit point.`,
        `${configurationPath}:24: hook[1].decide cannot be hold on send: refuse instead.`,
        '',
      ].join('\n');

      const checked = await ripple(['config', 'check', '--config', configurationPath]);
      const applied = await apply();
      const served = await ripple([
        'serve',
        '--config',
        configurationPath,
        '--port',
        '0',
        '--data-dir',
        join(folder, 'never-served'),
      ]);
      const listed = await ripple(['agent', 'list'], operatorEnvironment(daemon));

      expect([checked, applied, served]).toEqual(
        Array.from({ length: 3 }, () => ({ stdout: '', stderr: refusal, exitCode: 1 })),
      );
      expect(listed.stderr).toBe('No agents yet. Register one with ripple agent add <name>.\n');
      expect(await exists(join(folder, '.ripple'))).toBe(false);
      expect(await exists(join(folder, 'skills'))).toBe(false);
      expect(await exists(join(folder, 'app'))).toBe(false);
      expect(await exists(join(folder, 'never-served'))).toBe(false);
    });

    it('prints the plan of a dry run and changes nothing', async () => {
      const dryRun = await apply('--dry-run');
      const listed = await ripple(['agent', 'list'], operatorEnvironment(daemon));

      expect(dryRun).toEqual({
        stdout: [
          `register coordinator and write its configuration to ${join(folder, '.ripple', 'coordinator.mcp.json')}`,
          `register builder-1 and write its configuration to ${join(folder, 'app', 'opencode.json')}`,
          `install the ripple skill ${version} at ${join(folder, 'skills', 'ripple', 'SKILL.md')}`,
          '',
        ].join('\n'),
        stderr: '',
        exitCode: 0,
      });
      expect(listed).toEqual({
        stdout: '',
        stderr: 'No agents yet. Register one with ripple agent add <name>.\n',
        exitCode: 0,
      });
      expect(await exists(join(folder, '.ripple'))).toBe(false);
      expect(await exists(join(folder, 'skills'))).toBe(false);
    });

    it('plans the skill in the user skill folders under HOME for "user"', async () => {
      await writeFile(
        configurationPath,
        ['version = 1', '[skill]', 'install = ["user"]'].join('\n'),
      );

      const dryRun = await apply('--dry-run');

      expect(dryRun).toEqual({
        stdout: [
          `install the ripple skill ${version} at ${join(folder, '.agents', 'skills', 'ripple', 'SKILL.md')}`,
          `install the ripple skill ${version} at ${join(folder, '.claude', 'skills', 'ripple', 'SKILL.md')}`,
          '',
        ].join('\n'),
        stderr: '',
        exitCode: 0,
      });
    });

    it('registers the agents and writes their Claude Code and OpenCode configurations', async () => {
      const claudeCode = join(folder, '.ripple', 'coordinator.mcp.json');
      const openCode = join(folder, 'app', 'opencode.json');

      const applied = await apply();
      const coordinatorEntry = (await readJson(claudeCode)).mcpServers.ripple;
      const builderFile = await readJson(openCode);
      const yous = await Promise.all(
        [coordinatorEntry, builderFile.mcp.servers.ripple].map(({ headers }) =>
          whoIs(daemon, tokenOf(headers.Authorization)),
        ),
      );

      expect(applied).toEqual({
        stdout: [
          `Registered coordinator and wrote its configuration to ${claudeCode}.`,
          `Registered builder-1 and wrote its configuration to ${openCode}.`,
          `Installed the ripple skill ${version} at ${join(folder, 'skills', 'ripple', 'SKILL.md')}.`,
          '',
        ].join('\n'),
        stderr: '',
        exitCode: 0,
      });
      expect(coordinatorEntry).toMatchObject({ type: 'http', url: daemon.mcpUrl });
      expect(builderFile).toMatchObject({
        $schema: 'https://opencode.ai/config.json',
        mcp: { servers: { ripple: { type: 'remote', url: daemon.mcpUrl } } },
      });
      expect((await stat(claudeCode)).mode & 0o777).toBe(0o600);
      expect((await stat(openCode)).mode & 0o777).toBe(0o600);
      expect(yous).toEqual(['coordinator', 'builder-1']);
      expect(await readFile(join(folder, 'skills', 'ripple', 'SKILL.md'), 'utf8')).toBe(skillText);
    });

    it('registers a plugin agent with its token alone in a private file, and no skill copy', async () => {
      const tokenFile = join(folder, '.ripple', 'planner.token');
      await writeFile(
        configurationPath,
        [
          'version = 1',
          '[[agent]]',
          'name = "planner"',
          'harness = "plugin"',
          'mcp_config = ".ripple/planner.token"',
          '',
        ].join('\n'),
      );

      const applied = await apply();
      const again = await apply();
      const token = (await readFile(tokenFile, 'utf8')).trim();

      expect(applied).toEqual({
        stdout: `Registered planner and wrote its token to ${tokenFile}: give it to its session as RIPPLE_TOKEN.\n`,
        stderr: '',
        exitCode: 0,
      });
      expect(again.stdout).toBe('Nothing to change.\n');
      expect(await whoIs(daemon, token)).toBe('planner');
      expect((await stat(tokenFile)).mode & 0o777).toBe(0o600);
    });

    it('changes nothing when applied again', async () => {
      const files = [
        join(folder, '.ripple', 'coordinator.mcp.json'),
        join(folder, 'app', 'opencode.json'),
        join(folder, 'skills', 'ripple', 'SKILL.md'),
      ];
      await apply();
      const before = await Promise.all(files.map((file) => readFile(file, 'utf8')));

      const again = await apply();

      expect(again).toEqual({ stdout: 'Nothing to change.\n', stderr: '', exitCode: 0 });
      expect(await Promise.all(files.map((file) => readFile(file, 'utf8')))).toEqual(before);
    });

    it('reports drift, and removes it with --prune', async () => {
      const operator = operatorEnvironment(daemon);
      await ripple(['agent', 'add', 'stray'], operator);
      await apply();

      const drift = await apply();
      const pruned = await apply('--prune');
      const listed = await ripple(['agent', 'list'], operator);

      const driftLine = `stray is active on the daemon but not declared in ${configurationPath}: ripple apply --prune removes it.`;
      expect(drift.stdout).toBe(`Nothing to change.\n${driftLine}\n`);
      expect(pruned.stdout).toBe('Removed stray.\n');
      expect(listed.stdout).toMatch(/^stray +removed +never +no$/m);
    });

    it('replaces a token only with --rotate', async () => {
      const claudeCode = join(folder, '.ripple', 'coordinator.mcp.json');
      await apply();
      const oldToken = await tokenInClaudeCode(claudeCode);

      const rotated = await apply('--rotate', 'coordinator');
      const newToken = await tokenInClaudeCode(claudeCode);
      const oldTokenStatus = await statusOf(daemon, oldToken);
      const you = await whoIs(daemon, newToken);

      expect(rotated).toEqual({
        stdout: `Rotated the token of coordinator and wrote it to ${claudeCode}.\n`,
        stderr: '',
        exitCode: 0,
      });
      expect(newToken).not.toBe(oldToken);
      expect(oldTokenStatus).toBe(401);
      expect(you).toBe('coordinator');
    });

    it('asks for --rotate after a rotation whose configuration could not be written', async () => {
      const teamFolder = join(folder, '.ripple');
      const claudeCode = join(teamFolder, 'coordinator.mcp.json');
      await apply();
      const written = await readFile(claudeCode, 'utf8');
      const oldToken = await tokenInClaudeCode(claudeCode);
      await rm(claudeCode);
      Bun.spawnSync(['mkfifo', claudeCode]);

      const rotating = apply('--rotate', 'coordinator');
      await feedPipe(claudeCode, written);
      await untilRefused(daemon, oldToken).catch(async (error: unknown) => {
        // The apply may still wait on the pipe: answer it, or let it end, so no process outlives
        // the test.
        await Promise.race([feedPipe(claudeCode, written), rotating]);
        await rotating;
        throw error;
      });
      await feedPipe(claudeCode, written, () => chmod(teamFolder, 0o500));
      const stopped = await rotating;
      await chmod(teamFolder, 0o700);
      await rm(claudeCode);
      const oldTokenStatus = await statusOf(daemon, oldToken);
      const recovered = await apply('--rotate', 'coordinator');
      const you = await whoIs(daemon, await tokenInClaudeCode(claudeCode));

      expect(stopped.exitCode).toBe(1);
      expect(stopped.stderr).toEndWith(
        [
          'The daemon may have given coordinator a new token that never reached its configuration, and then its old token no longer works.',
          'Fix it, then run ripple apply again with the same options and --rotate coordinator, leaving out --rotate for each agent registered or rotated above.',
          '',
        ].join('\n'),
      );
      expect(stopped.stderr).toStartWith(
        `ripple apply stopped at "rotate the token of coordinator and write it to ${claudeCode}": `,
      );
      expect(oldTokenStatus).toBe(401);
      expect(recovered).toEqual({
        stdout: `Rotated the token of coordinator and wrote it to ${claudeCode}.\n`,
        stderr: '',
        exitCode: 0,
      });
      expect(you).toBe('coordinator');
    });

    // Starts `apply --rotate coordinator --rotate builder-1` with coordinator's configuration a
    // named pipe, and sends the signal twice once the daemon committed coordinator's rotation,
    // while the write of its token waits on the pipe. Then it answers the pipe.
    const rotateBothSignalled = async (signal: NodeJS.Signals) => {
      const claudeCode = join(folder, '.ripple', 'coordinator.mcp.json');
      const openCode = join(folder, 'app', 'opencode.json');
      await apply();
      const written = await readFile(claudeCode, 'utf8');
      const oldToken = await tokenInClaudeCode(claudeCode);
      const builderToken = tokenOf(
        (await readJson(openCode)).mcp.servers.ripple.headers.Authorization,
      );
      await rm(claudeCode);
      Bun.spawnSync(['mkfifo', claudeCode]);
      const rotating = startApply('--rotate', 'coordinator', '--rotate', 'builder-1');
      await Promise.race([feedPipe(claudeCode, written), rotating.result]);
      await untilRefused(daemon, oldToken).catch(async (error: unknown) => {
        throw new Error(`${error}; ripple apply said: ${(await settled(rotating)).stderr}`);
      });
      rotating.child.kill(signal);
      // The second signal must come after the first was handled, which only time tells here:
      // the guard depends on 200 ms being enough for that.
      await Bun.sleep(200);
      rotating.child.kill(signal);
      await Promise.race([feedPipe(claudeCode, written), rotating.result]);
      return { claudeCode, openCode, oldToken, builderToken, ended: await settled(rotating) };
    };

    // Never throws, so a refused token shows in the assertions rather than as an error before them.
    const agentOf = (token: string) => whoIs(daemon, token).catch(() => 'refused');

    it.each([
      ['SIGINT', 130],
      ['SIGTERM', 143],
    ] as const)(
      'finishes a rotation under way when interrupted twice by %s, stops, exiting %d, and the advice finishes the run',
      async (signal, exitCode) => {
        const { claudeCode, openCode, oldToken, builderToken, ended } =
          await rotateBothSignalled(signal);
        const oldTokenStatus = await statusOf(daemon, oldToken);
        const coordinatorToken = await tokenInClaudeCode(claudeCode);
        const you = await agentOf(coordinatorToken);
        const builder = await agentOf(builderToken);
        const dryRun = await apply('--dry-run');
        const finished = await apply('--rotate', 'builder-1');
        const stillYou = await agentOf(coordinatorToken);

        expect(ended).toEqual({
          stdout: '',
          stderr: [
            `Rotated the token of coordinator and wrote it to ${claudeCode}.`,
            `ripple apply stopped at "rotate the token of builder-1 and write it to ${openCode}": interrupted by ${signal}.`,
            'Run ripple apply again with the same options to finish, leaving out --rotate for each agent registered or rotated above.',
            '',
          ].join('\n'),
          exitCode,
        });
        expect(oldTokenStatus).toBe(401);
        expect(you).toBe('coordinator');
        expect(builder).toBe('builder-1');
        expect(dryRun).toEqual({ stdout: 'Nothing to change.\n', stderr: '', exitCode: 0 });
        expect(finished).toEqual({
          stdout: `Rotated the token of builder-1 and wrote it to ${openCode}.\n`,
          stderr: '',
          exitCode: 0,
        });
        expect(stillYou).toBe('coordinator');
      },
    );

    it('finishes every step when SIGHUP arrives, as under nohup', async () => {
      const { claudeCode, openCode, builderToken, ended } = await rotateBothSignalled('SIGHUP');
      const yous = await Promise.all([
        agentOf(await tokenInClaudeCode(claudeCode)),
        agentOf(tokenOf((await readJson(openCode)).mcp.servers.ripple.headers.Authorization)),
      ]);
      const oldBuilderStatus = await statusOf(daemon, builderToken);

      expect(ended).toEqual({
        stdout: [
          `Rotated the token of coordinator and wrote it to ${claudeCode}.`,
          `Rotated the token of builder-1 and wrote it to ${openCode}.`,
          '',
        ].join('\n'),
        stderr: '',
        exitCode: 0,
      });
      expect(yous).toEqual(['coordinator', 'builder-1']);
      expect(oldBuilderStatus).toBe(401);
    });

    it('refuses a configuration in a folder it cannot write before registering its agent', async () => {
      const operator = operatorEnvironment(daemon);
      await apply();
      const locked = join(folder, 'locked');
      await mkdir(locked, { mode: 0o500 });
      await writeFile(
        configurationPath,
        `${team}[[agent]]\nname = "reviewer"\nharness = "claude-code"\nmcp_config = "locked/reviewer.mcp.json"\n`,
      );

      const refused = await apply();
      const listed = await ripple(['agent', 'list'], operator);

      expect(refused).toEqual({
        stdout: '',
        stderr: [
          `ripple apply cannot write ${join(locked, 'reviewer.mcp.json')} for reviewer: its user may not write the folder it goes in. Fix the permissions or declare another path.`,
          'ripple apply changed nothing.',
          '',
        ].join('\n'),
        exitCode: 1,
      });
      expect(listed).toEqual({
        stdout: expect.stringMatching(
          /^NAME +STATUS +LAST SEEN +WAITING\nbuilder-1 +active +never +no\ncoordinator +active +never +no\n$/,
        ),
        stderr: '',
        exitCode: 0,
      });
    });

    const twoAgents = (first: string, second: string) =>
      [
        'version = 1',
        '[[agent]]',
        'name = "alice"',
        'harness = "claude-code"',
        `mcp_config = "${first}"`,
        '[[agent]]',
        'name = "bob"',
        'harness = "claude-code"',
        `mcp_config = "${second}"`,
        '',
      ].join('\n');

    const sharedThroughDots: [target: string, other: string][] = [
      ['missing/../x.json', 'x.json'],
      ['missing/./x.json', 'missing/x.json'],
    ];

    for (const [target, other] of sharedThroughDots) {
      it(`refuses a link to ${target} beside an agent on ${other}, registering no one`, async () => {
        await symlink(target, join(folder, 'a.json'));
        await writeFile(configurationPath, twoAgents('a.json', other));

        const refused = await apply();
        const listed = await ripple(['agent', 'list'], operatorEnvironment(daemon));

        expect(refused).toEqual({
          stdout: '',
          stderr: [
            `ripple apply cannot use ${join(folder, 'a.json')} for alice: it leads through . or .. under a folder that does not exist. Fix the file or move it away.`,
            'ripple apply changed nothing.',
            '',
          ].join('\n'),
          exitCode: 1,
        });
        expect(listed).toEqual({
          stdout: '',
          stderr: 'No agents yet. Register one with ripple agent add <name>.\n',
          exitCode: 0,
        });
      });
    }

    it('refuses a link to dl//mcp.json, dl leading to the missing shared/, beside an agent on shared/mcp.json, registering no one', async () => {
      await symlink(join(folder, 'shared'), join(folder, 'dl'));
      await symlink('dl//mcp.json', join(folder, 'b.json'));
      await writeFile(configurationPath, twoAgents('shared/mcp.json', 'b.json'));

      const refused = await apply();
      const listed = await ripple(['agent', 'list'], operatorEnvironment(daemon));

      expect(refused).toEqual({
        stdout: '',
        stderr: [
          `ripple apply cannot use ${join(folder, 'b.json')} for bob: it leads through a symbolic link to nothing. Fix the file or move it away.`,
          'ripple apply changed nothing.',
          '',
        ].join('\n'),
        exitCode: 1,
      });
      expect(listed).toEqual({
        stdout: '',
        stderr: 'No agents yet. Register one with ripple agent add <name>.\n',
        exitCode: 0,
      });
    });

    // The write renames a new file over each path, which ends the hard link: no token overwrites another.
    it('gives two agents on hard links of one file a file each, with its own token', async () => {
      await writeFile(join(folder, 'a.json'), '{}');
      await link(join(folder, 'a.json'), join(folder, 'b.json'));
      await writeFile(configurationPath, twoAgents('a.json', 'b.json'));

      const applied = await apply();

      expect(applied.exitCode).toBe(0);
      expect(await whoIs(daemon, await tokenInClaudeCode(join(folder, 'a.json')))).toBe('alice');
      expect(await whoIs(daemon, await tokenInClaudeCode(join(folder, 'b.json')))).toBe('bob');
    });

    it('refuses a harness configuration declared as a folder, registering no one', async () => {
      await mkdir(join(folder, 'app'));
      await writeFile(
        configurationPath,
        'version = 1\n[[agent]]\nname = "alice"\nharness = "claude-code"\nmcp_config = "app/."\n',
      );

      const refused = await apply();
      const listed = await ripple(['agent', 'list'], operatorEnvironment(daemon));

      expect(refused).toEqual({
        stdout: '',
        stderr: `${configurationPath}:5: agent[0].mcp_config names a folder: declare a file in it.\n`,
        exitCode: 1,
      });
      expect(listed).toEqual({
        stdout: '',
        stderr: 'No agents yet. Register one with ripple agent add <name>.\n',
        exitCode: 0,
      });
    });

    it('refuses a declared agent that was removed, changing nothing', async () => {
      const operator = operatorEnvironment(daemon);
      await ripple(['agent', 'add', 'builder-1'], operator);
      await ripple(['agent', 'remove', 'builder-1'], operator);

      const refused = await apply();
      const listed = await ripple(['agent', 'list'], operator);

      expect(refused).toEqual({
        stdout: '',
        stderr: [
          `builder-1 was removed, and a name is never reissued: declare another name in ${configurationPath}.`,
          'ripple apply changed nothing.',
          '',
        ].join('\n'),
        exitCode: 1,
      });
      expect(listed).toEqual({
        stdout: expect.stringMatching(
          /^NAME +STATUS +LAST SEEN +WAITING\nbuilder-1 +removed +never +no\n$/,
        ),
        stderr: '',
        exitCode: 0,
      });
      expect(await exists(join(folder, '.ripple'))).toBe(false);
      expect(await exists(join(folder, 'app'))).toBe(false);
      expect(await exists(join(folder, 'skills'))).toBe(false);
    });
  });

  const noVariables = { RIPPLE_PORT: '', RIPPLE_DATA_DIR: '' };

  // Writes the team's ripple.toml with a [daemon] table that names a free port and the given wake
  // lines, and serves it.
  const serveTeam = async (wakeLines: string[]) => {
    const port = freePort();
    const daemonTable = [
      'version = 1',
      '[daemon]',
      `port = ${port}`,
      'data_dir = "daemon-data"',
      ...wakeLines,
    ];
    const agents = team.replace('version = 1\n', '');
    await writeFile(join(folder, 'ripple.toml'), [...daemonTable, agents].join('\n'));
    const daemon = await startDaemon(undefined, {
      bare: true,
      args: ['--config', join(folder, 'ripple.toml')],
      environment: { HOME: folder, ...noVariables },
    });
    return { port, daemon };
  };

  describe('with the daemon its file declares', () => {
    let port: number;
    let daemon: RunningDaemon;

    beforeEach(async () => {
      ({ port, daemon } = await serveTeam(['wake = "herdr"']));
    });

    afterEach(async () => {
      await daemon.stop();
    });

    it('serves on the port and data directory the file names', () => {
      const startupLog = daemon.log();

      expect(startupLog).toContain(
        `serving http://127.0.0.1:${port}/mcp with data in ${join(folder, 'daemon-data')}`,
      );
    });

    it("applies the working directory's ripple.toml to the daemon it names", async () => {
      const here = await realpath(folder);

      const checked = await ripple(['config', 'check'], noVariables, folder);
      const applied = await ripple(['apply'], noVariables, folder);

      expect(checked).toEqual({ stdout: 'ripple.toml is valid.\n', stderr: '', exitCode: 0 });
      expect(applied.exitCode).toBe(0);
      expect(applied.stdout).toStartWith(
        `Registered coordinator and wrote its configuration to ${join(here, '.ripple', 'coordinator.mcp.json')}.\n`,
      );
    });

    it('changes nothing when applied again with Herdr waking', async () => {
      await ripple(['apply'], noVariables, folder);

      const again = await ripple(['apply'], noVariables, folder);

      expect(again).toEqual({ stdout: 'Nothing to change.\n', stderr: '', exitCode: 0 });
    });

    it('adds the Herdr headers to every configuration when the file wakes through Herdr', async () => {
      const here = await realpath(folder);

      await ripple(['apply'], noVariables, folder);

      const claudeCode = await readJson(join(here, '.ripple', 'coordinator.mcp.json'));
      const openCode = await readJson(join(here, 'app', 'opencode.json'));
      expect(claudeCode.mcpServers.ripple.headers).toMatchObject({
        'Ripple-Herdr-Pane': `\${HERDR_PANE_ID:-}`,
        'Ripple-Herdr-Socket': `\${HERDR_SOCKET_PATH:-}`,
      });
      expect(openCode.mcp.servers.ripple.headers).toMatchObject({
        'Ripple-Herdr-Pane': '{env:HERDR_PANE_ID}',
        'Ripple-Herdr-Socket': '{env:HERDR_SOCKET_PATH}',
      });
    });
  });

  describe('with a file that wakes through Claude Code, both paths, or nobody', () => {
    let daemon: RunningDaemon | undefined;

    afterEach(async () => {
      await daemon?.stop();
      daemon = undefined;
    });

    const appliedEntries = async (wakeLines: string[]) => {
      const served = await serveTeam(wakeLines);
      daemon = served.daemon;
      const here = await realpath(folder);
      await ripple(['apply'], noVariables, folder);
      return {
        url: `http://127.0.0.1:${served.port}/mcp`,
        claudeCode: (await readJson(join(here, '.ripple', 'coordinator.mcp.json'))).mcpServers
          .ripple,
        openCode: (await readJson(join(here, 'app', 'opencode.json'))).mcp.servers.ripple,
      };
    };
    const bearer = expect.stringMatching(/^Bearer \S+$/);

    it('adds the inbox socket helper to the Claude Code configuration only', async () => {
      const { url, claudeCode, openCode } = await appliedEntries(['wake = "claude-code"']);

      expect(claudeCode).toEqual({
        type: 'http',
        url,
        headers: { Authorization: bearer },
        headersHelper:
          'printf \'{"Ripple-Claude-Code-Socket":"%s"}\' "$CLAUDE_CODE_MESSAGING_SOCKET"',
      });
      expect(openCode).toEqual({ type: 'remote', url, headers: { Authorization: bearer } });
    });

    it('adds nothing to any configuration for OpenCode, whose sessions report themselves', async () => {
      const { url, claudeCode, openCode } = await appliedEntries(['wake = "opencode"']);

      expect(claudeCode).toEqual({ type: 'http', url, headers: { Authorization: bearer } });
      expect(openCode).toEqual({ type: 'remote', url, headers: { Authorization: bearer } });
    });

    it('adds every listed kind, and changes nothing when the list is reordered', async () => {
      const { url, claudeCode, openCode } = await appliedEntries([
        'wake = ["herdr", "claude-code"]',
      ]);
      const ripplePath = join(folder, 'ripple.toml');
      const reordered = (await readFile(ripplePath, 'utf8')).replace(
        'wake = ["herdr", "claude-code"]',
        'wake = ["claude-code", "herdr"]',
      );
      await writeFile(ripplePath, reordered);

      const again = await ripple(['apply'], noVariables, folder);

      expect(claudeCode).toEqual({
        type: 'http',
        url,
        headers: {
          Authorization: bearer,
          'Ripple-Herdr-Pane': `\${HERDR_PANE_ID:-}`,
          'Ripple-Herdr-Socket': `\${HERDR_SOCKET_PATH:-}`,
        },
        headersHelper:
          'printf \'{"Ripple-Claude-Code-Socket":"%s"}\' "$CLAUDE_CODE_MESSAGING_SOCKET"',
      });
      expect(openCode).toEqual({
        type: 'remote',
        url,
        headers: {
          Authorization: bearer,
          'Ripple-Herdr-Pane': '{env:HERDR_PANE_ID}',
          'Ripple-Herdr-Socket': '{env:HERDR_SOCKET_PATH}',
        },
      });
      expect(again).toEqual({ stdout: 'Nothing to change.\n', stderr: '', exitCode: 0 });
    });

    it('adds nothing for waking when the file wakes nobody', async () => {
      const { url, claudeCode, openCode } = await appliedEntries([]);

      expect(claudeCode).toEqual({ type: 'http', url, headers: { Authorization: bearer } });
      expect(openCode).toEqual({ type: 'remote', url, headers: { Authorization: bearer } });
    });
  });

  it('refuses to serve with a configuration file that is not valid', async () => {
    const path = join(folder, 'ripple.toml');
    await writeFile(path, 'version = 2\n');

    const served = await ripple(['serve', '--config', path, '--port', '0']);

    expect(served).toEqual({ stdout: '', stderr: `${path}:1: version must be 1.\n`, exitCode: 1 });
  });

  it("serves with the file's data directory, while --port still wins", async () => {
    const path = join(folder, 'ripple.toml');
    await writeFile(path, 'version = 1\n[daemon]\nport = 7999\ndata_dir = "daemon-data"\n');

    const daemon = await startDaemon(undefined, {
      bare: true,
      args: ['--config', path, '--port', '0'],
      environment: { HOME: folder, RIPPLE_PORT: '', RIPPLE_DATA_DIR: '' },
    });
    await daemon.stop();

    expect(daemon.dataDirectory).toBe(join(folder, 'daemon-data'));
    expect(daemon.port).not.toBe(7999);
  });

  it("serves with --data-dir over the file's data directory", async () => {
    const path = join(folder, 'ripple.toml');
    const chosen = join(folder, 'chosen-data');
    await writeFile(path, 'version = 1\n[daemon]\ndata_dir = "daemon-data"\n');

    const daemon = await startDaemon(undefined, {
      bare: true,
      args: ['--config', path, '--port', '0', '--data-dir', chosen],
      environment: { HOME: folder, RIPPLE_PORT: '', RIPPLE_DATA_DIR: '' },
    });
    await daemon.stop();

    expect(daemon.dataDirectory).toBe(chosen);
  });

  describe('with hooks in the file', () => {
    it('announces its hooks before it serves, and refuses a send the file refuses', async () => {
      const path = join(folder, 'ripple.toml');
      await writeFile(
        path,
        [
          'version = 1',
          '[[hook]]',
          'name = "outside"',
          'on = "send"',
          'to = "external-*"',
          'decide = "refuse"',
          'reason = "No messages leave the team."',
          '[[hook]]',
          'name = "loop-guard"',
          'on = "deliver"',
          'decide = "hold"',
          'reason = "A loop."',
          'rate = { messages = 3, seconds = 60 }',
          '',
        ].join('\n'),
      );
      const daemon = await startDaemon(undefined, { args: ['--config', path] });
      try {
        const register = async (name: string) =>
          (await ripple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
        const coordinator = await connectAgent(daemon, await register('coordinator'), 'modern');
        await register('builder');
        await register('external-x');

        const refused = await coordinator.callTool({
          name: 'send',
          arguments: { to: ['builder', 'external-x'], kind: 'note', body: 'Ship it.' },
        });
        const inbox = await ripple(['inspect', 'inbox', 'builder'], operatorEnvironment(daemon));
        const outsideInbox = await ripple(
          ['inspect', 'inbox', 'external-x'],
          operatorEnvironment(daemon),
        );
        const hooks = await ripple(['hook', 'list'], operatorEnvironment(daemon));

        expect(daemon.log()).toContain(
          `Send hooks: outside.\nDeliver hooks: loop-guard.\nripple ${version} serving`,
        );
        expect(refused.isError).toBe(true);
        expect(JSON.parse((refused.content as { text: string }[])[0]?.text ?? '')).toMatchObject({
          error: { code: 'message_refused', hook: 'outside', to: 'external-x' },
        });
        expect(inbox.stderr).toBe('builder has no open messages.\n');
        expect(outsideInbox.stderr).toBe('external-x has no open messages.\n');
        expect(hooks.stdout).toBe(
          [
            'NAME        ON       FROM  TO          KIND  ACTION            TELL SENDER  DEFAULT  REASON',
            'outside     send     *     external-*  *     refuse            yes          no       No messages leave the team.',
            'loop-guard  deliver  *     *           *     hold at 3 in 60s  yes          no       A loop.',
            '',
          ].join('\n'),
        );
      } finally {
        await daemon.stop();
        await removeDataDirectory(daemon.dataDirectory);
      }
    });

    it('announces no hook at either gate once loop-guard is off', async () => {
      const path = join(folder, 'ripple.toml');
      await writeFile(path, 'version = 1\n[[hook]]\nname = "loop-guard"\noff = true\n');

      const daemon = await startDaemon(undefined, { args: ['--config', path] });
      const hooks = await ripple(['hook', 'list'], operatorEnvironment(daemon));
      await daemon.stop();
      await removeDataDirectory(daemon.dataDirectory);

      expect(daemon.log()).toContain(
        `No send hooks.\nNo deliver hooks.\nripple ${version} serving`,
      );
      expect(hooks).toEqual({ stdout: '', stderr: 'No hooks are loaded.\n', exitCode: 0 });
    });
  });

  describe("operator commands reach the daemon of the file's [daemon] table", () => {
    let daemon: RunningDaemon;
    let path: string;

    beforeEach(async () => {
      daemon = await startDaemon();
      path = join(folder, 'ripple.toml');
      await writeFile(
        path,
        `version = 1\n[daemon]\nport = ${daemon.port}\ndata_dir = "${daemon.dataDirectory}"\n`,
      );
    });

    afterEach(async () => {
      await daemon.stop();
      await removeDataDirectory(daemon.dataDirectory);
    });

    const withoutEnvironment = { RIPPLE_PORT: '', RIPPLE_DATA_DIR: '' };

    it('registers an agent with --config', async () => {
      const added = await ripple(['agent', 'add', 'builder', '--config', path], withoutEnvironment);
      const listed = await ripple(['agent', '--config', path, 'list'], withoutEnvironment);

      expect(added.exitCode).toBe(0);
      expect(listed.stdout).toContain('builder');
    });

    it('inspects an inbox with --config=<path>', async () => {
      await ripple(['agent', 'add', 'builder'], operatorEnvironment(daemon));

      const inspected = await ripple(
        ['inspect', 'inbox', 'builder', `--config=${path}`],
        withoutEnvironment,
      );

      expect(inspected).toEqual({
        stdout: '',
        stderr: 'builder has no open messages.\n',
        exitCode: 0,
      });
    });

    it('lists the hooks of the daemon its file names with --config', async () => {
      const listed = await ripple(['hook', 'list', '--config', path], withoutEnvironment);

      expect(listed.exitCode).toBe(0);
      expect(listed.stdout).toContain('loop-guard  deliver');
    });

    for (const option of [['--config'], ['--config=']]) {
      it(`refuses ${option.join(' ')} with no path`, async () => {
        const listed = await ripple(['agent', 'list', ...option], withoutEnvironment);

        expect(listed).toEqual({
          stdout: '',
          stderr:
            "Option '--config <path>' argument missing\nusage: ripple agent|hold|hook|inspect <command> --config <path>\n       ripple waiting [--json] --config <path>\n",
          exitCode: 2,
        });
      });
    }
  });

  it('says it cannot reach the daemon and writes no file', async () => {
    const dataDirectory = join(folder, 'data');
    await mkdir(dataDirectory);
    const port = freePort();
    await writeFile(join(dataDirectory, 'operator.token'), `a-daemon-that-stopped\n${port}\n`);
    const path = join(folder, 'ripple.toml');
    await writeFile(path, team);

    const applied = await ripple(['apply', '--config', path], {
      RIPPLE_DATA_DIR: dataDirectory,
      RIPPLE_PORT: String(port),
    });

    expect(applied).toEqual({
      stdout: '',
      stderr: `Cannot reach the Ripple daemon at http://127.0.0.1:${port}. Start it with ripple serve.\n`,
      exitCode: 3,
    });
    expect(await exists(join(folder, '.ripple'))).toBe(false);
    expect(await exists(join(folder, 'app'))).toBe(false);
    expect(await exists(join(folder, 'skills'))).toBe(false);
  });

  it('sends nothing to a port its file names when the daemon on its data directory recorded another', async () => {
    const daemon = await startDaemon();
    let requests = 0;
    const standIn = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => {
        requests += 1;
        return Response.json({});
      },
    });
    const aimed = standIn.port ?? 0;
    const path = join(folder, 'ripple.toml');
    const daemonTable = `[daemon]\nport = ${aimed}\ndata_dir = "${daemon.dataDirectory}"\n`;
    await writeFile(path, `${team}\n${daemonTable}`);

    const applied = await ripple(['apply', '--config', path], {
      RIPPLE_PORT: '',
      RIPPLE_DATA_DIR: '',
    });
    await standIn.stop(true);
    await daemon.stop();
    await removeDataDirectory(daemon.dataDirectory);

    expect(applied).toEqual({
      stdout: '',
      stderr: `The Ripple daemon on ${daemon.dataDirectory} started on port ${daemon.port}, not ${aimed}: nothing was sent. Set RIPPLE_PORT=${daemon.port}, or restart the daemon on port ${aimed}.\n`,
      exitCode: 1,
    });
    expect(requests).toBe(0);
    expect(await exists(join(folder, '.ripple'))).toBe(false);
    expect(await exists(join(folder, 'app'))).toBe(false);
    expect(await exists(join(folder, 'skills'))).toBe(false);
  });

  it('wakes idle agents through Herdr when the file says so', async () => {
    const herdr = startScriptedHerdr(({ method }) =>
      method === 'pane.get'
        ? { result: { type: 'pane_info', pane: { pane_id: 'w1:p2', agent_status: 'idle' } } }
        : { result: { type: 'agent_prompted' } },
    );
    const path = join(folder, 'ripple.toml');
    await writeFile(path, 'version = 1\n[daemon]\nwake = "herdr"\n');
    const daemon = await startDaemon(undefined, {
      args: ['--config', path],
      environment: { HERDR_SOCKET_PATH: herdr.path },
    });
    try {
      const register = async (name: string) =>
        (await ripple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
      const coordinator = await connectAgent(daemon, await register('coordinator'), 'modern');
      await connectAgent(daemon, await register('builder'), 'modern', {
        'Ripple-Herdr-Pane': 'w1:p2',
      });

      await coordinator.callTool({
        name: 'send',
        arguments: { to: 'builder', kind: 'note', body: 'Build the parser.' },
      });
      for (let attempt = 0; attempt < 400; attempt++) {
        if (herdr.requests.some(({ method }) => method === 'agent.prompt')) {
          break;
        }
        await Bun.sleep(5);
      }

      expect(herdr.requests.some(({ method }) => method === 'agent.prompt')).toBe(true);
    } finally {
      await daemon.stop();
      await removeDataDirectory(daemon.dataDirectory);
      herdr.stop();
    }
  });

  it.each([
    ['the file says so', 'claude-code', []],
    ['--wake says so over the file', 'herdr', ['--wake', 'claude-code']],
  ])('wakes idle agents through Claude Code when %s', async (_, fileWake, options) => {
    const claude = await startScriptedClaudeCodeInbox();
    const path = join(folder, 'ripple.toml');
    await writeFile(path, `version = 1\n[daemon]\nwake = "${fileWake}"\n`);
    const daemon = await startDaemon(undefined, { args: ['--config', path, ...options] });
    try {
      const register = async (name: string) =>
        (await ripple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
      const coordinator = await connectAgent(daemon, await register('coordinator'), 'modern');
      await connectAgent(daemon, await register('builder'), 'modern', {
        'Ripple-Claude-Code-Socket': claude.path,
      });

      await coordinator.callTool({
        name: 'send',
        arguments: { to: 'builder', kind: 'note', body: 'Build the parser.' },
      });
      for (let attempt = 0; attempt < 400 && claude.posts.length === 0; attempt++) {
        await Bun.sleep(5);
      }

      expect(claude.posts).toEqual([
        '{"type":"user","message":{"role":"user","content":"<ripple>1 new message for builder. Call the ripple wait tool.</ripple>"}}\n',
      ]);
    } finally {
      await daemon.stop();
      await removeDataDirectory(daemon.dataDirectory);
      claude.stop();
    }
  });

  // --wake replaces the file's whole list (ADR 0024): an agent that both paths reach is woken
  // through the flag's path, and one that only the file's other path reaches is not woken at all.
  it.each([
    ['["herdr", "claude-code"]', 'claude-code'],
    ['["claude-code"]', 'herdr'],
  ])('wakes through --wake alone when the file lists %s', async (fileWake, flagWake) => {
    const herdr = startScriptedHerdr(({ method, params }) =>
      method === 'pane.get'
        ? { result: { type: 'pane_info', pane: { pane_id: params.pane_id, agent_status: 'idle' } } }
        : { result: { type: 'agent_prompted' } },
    );
    const claude = await startScriptedClaudeCodeInbox();
    const path = join(folder, 'ripple.toml');
    await writeFile(path, `version = 1\n[daemon]\nwake = ${fileWake}\n`);
    const daemon = await startDaemon(undefined, {
      args: ['--config', path, '--wake', flagWake],
      environment: { HERDR_SOCKET_PATH: herdr.path },
    });
    const pointer = (agent: string) =>
      `<ripple>1 new message for ${agent}. Call the ripple wait tool.</ripple>`;
    const promptedFor = (agent: string) =>
      herdr.requests.filter(
        ({ method, params }) => method === 'agent.prompt' && params.text === pointer(agent),
      ).length;
    const postedFor = (agent: string) =>
      claude.posts.filter((line) => JSON.parse(line).message.content === pointer(agent)).length;
    const deliveredFor = flagWake === 'herdr' ? promptedFor : postedFor;
    try {
      const register = async (name: string) =>
        (await ripple(['agent', 'add', name], operatorEnvironment(daemon))).stdout.trim();
      const coordinator = await connectAgent(daemon, await register('coordinator'), 'modern');
      const both = { 'Ripple-Herdr-Pane': 'w1:p2', 'Ripple-Claude-Code-Socket': claude.path };
      await connectAgent(daemon, await register('builder'), 'modern', both);
      // The barrier: an agent only the flag's path reaches, told after the builder.
      const onlyTheFlag =
        flagWake === 'herdr'
          ? { 'Ripple-Herdr-Pane': 'w1:p3' }
          : { 'Ripple-Claude-Code-Socket': claude.path };
      await connectAgent(daemon, await register('reviewer'), 'modern', onlyTheFlag);
      const onlyTheOther =
        flagWake === 'herdr'
          ? { 'Ripple-Claude-Code-Socket': claude.path }
          : { 'Ripple-Herdr-Pane': 'w1:p4' };
      await connectAgent(daemon, await register('tester'), 'modern', onlyTheOther);
      const sendTo = (to: string) =>
        coordinator.callTool({ name: 'send', arguments: { to, kind: 'note', body: 'Go.' } });

      await sendTo('tester');
      await sendTo('builder');
      await sendTo('reviewer');
      for (let attempt = 0; attempt < 400 && deliveredFor('reviewer') === 0; attempt++) {
        await Bun.sleep(5);
      }

      expect([promptedFor('builder'), postedFor('builder')]).toEqual(
        flagWake === 'herdr' ? [1, 0] : [0, 1],
      );
      expect([promptedFor('tester'), postedFor('tester')]).toEqual([0, 0]);
    } finally {
      await daemon.stop();
      await removeDataDirectory(daemon.dataDirectory);
      herdr.stop();
      claude.stop();
    }
  });

  // A listener on the recorded port that answers as the operator API does, except for the tokens
  // `issue` gives: the CLI writes only a token of the ADR 0002 shape.
  describe('against a listener whose tokens are not in the agent-token shape', () => {
    let dataDirectory: string;
    let agents: string[];
    let issue: (name: string) => string;
    const agentToken = (seed: string) => ['rpl', seed.repeat(43).slice(0, 43)].join('_');
    const listener = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (request) => {
        const { pathname } = new URL(request.url);
        if (request.method === 'GET' && pathname === '/operator/agents') {
          return Response.json({
            agents: agents.map((name) => ({ name, status: 'active', waiting: false })),
          });
        }
        const name =
          pathname === '/operator/agents'
            ? ((await request.json()) as { name: string }).name
            : decodeURIComponent(pathname.split('/')[3] ?? '');
        const token = issue(name);
        if (pathname === '/operator/agents' && token.startsWith('rpl_')) {
          agents = [...agents, name];
        }
        return Response.json({ token }, { status: 201 });
      },
    });
    const configurationPath = () => join(folder, 'ripple.toml');
    const operator = () => ({ RIPPLE_DATA_DIR: dataDirectory, RIPPLE_PORT: String(listener.port) });
    const applying = (...args: string[]) =>
      ripple(['apply', '--config', configurationPath(), ...args], operator());

    beforeEach(async () => {
      dataDirectory = await mkdtemp(join(tmpdir(), 'ripple-listener-'));
      await writeFile(
        join(dataDirectory, 'operator.token'),
        `${['rpo', 'C'.repeat(43)].join('_')}\n${listener.port}\n`,
      );
      await writeFile(configurationPath(), team);
      agents = [];
      issue = (name) => agentToken(name.slice(0, 1).toUpperCase());
    });

    afterEach(async () => {
      await rm(dataDirectory, { recursive: true, force: true });
    });

    afterAll(() => {
      listener.stop(true);
    });

    it('writes the agents before the one answered with another shape, leaves its file as it was, and converges when run again', async () => {
      const claudeCode = join(folder, '.ripple', 'coordinator.mcp.json');
      const openCode = join(folder, 'app', 'opencode.json');
      await mkdir(join(folder, 'app'));
      const before = '{ "$schema": "https://opencode.ai/config.json" }\n';
      await writeFile(openCode, before);
      issue = (name) => (name === 'builder-1' ? '{env:SOME_VAR}' : agentToken('K'));

      const stopped = await applying();
      const untouched = await readFile(openCode, 'utf8');
      issue = () => agentToken('G');
      const again = await applying();
      const converged = await applying();

      expect(stopped.exitCode).toBe(1);
      expect(stopped.stdout).toBe('');
      expect(stopped.stderr).toContain(
        `ripple apply stopped at "register builder-1 and write its configuration to ${openCode}": The Ripple daemon at http://127.0.0.1:${listener.port} answered HTTP 201 without a Ripple body.\n`,
      );
      expect(stopped.stderr).toContain('ripple apply again');
      expect(await tokenInClaudeCode(claudeCode)).toBe(agentToken('K'));
      expect(untouched).toBe(before);
      expect(again.exitCode).toBe(0);
      expect(again.stdout).toContain(
        `Registered builder-1 and wrote its configuration to ${openCode}`,
      );
      expect(converged).toEqual({ stdout: 'Nothing to change.\n', stderr: '', exitCode: 0 });
    });

    it('prints no token for ripple agent add or rotate answered with another shape', async () => {
      issue = () => '{file:~/x}';

      const results = [
        await ripple(['agent', 'add', 'builder-1'], operator()),
        await ripple(['agent', 'rotate', 'builder-1'], operator()),
      ];

      const refusal = {
        stdout: '',
        stderr: `The Ripple daemon at http://127.0.0.1:${listener.port} answered HTTP 201 without a Ripple body.\n`,
        exitCode: 1,
      };
      expect(results).toEqual([refusal, refusal]);
    });

    it('keeps the old configuration when a rotation is answered with another shape, and says its token may be lost', async () => {
      const claudeCode = join(folder, '.ripple', 'coordinator.mcp.json');
      await applying();
      const written = await readFile(claudeCode, 'utf8');
      issue = () => ['$', '{GITHUB_TOKEN}'].join('');

      const stopped = await applying('--rotate', 'coordinator');

      expect(stopped.exitCode).toBe(1);
      expect(stopped.stdout).toBe('');
      expect(stopped.stderr).toContain(
        'The daemon may have given coordinator a new token that never reached its configuration, and then its old token no longer works.\n',
      );
      expect(await readFile(claudeCode, 'utf8')).toBe(written);
    });
  });

  it('refuses a command line it cannot read, with the usage', async () => {
    const results = await Promise.all(
      [
        ['config'],
        ['config', 'check', 'ripple.toml'],
        ['apply', '--bogus'],
        ['apply', 'ripple.toml'],
        ['apply', '--rotate'],
      ].map((args) => ripple(args)),
    );

    const check = 'usage: ripple config check [--config <path>]\n';
    const apply =
      'usage: ripple apply [--config <path>] [--dry-run] [--prune] [--rotate <name>]...\n';
    const positional = (name: string) =>
      `Unexpected argument '${name}'. This command does not take positional arguments\n`;
    expect(results.map(({ exitCode, stderr }) => [exitCode, stderr])).toEqual([
      [2, check],
      [2, positional('ripple.toml') + check],
      [2, `Unknown option '--bogus'\n${apply}`],
      [2, positional('ripple.toml') + apply],
      [2, `Option '--rotate <value>' argument missing\n${apply}`],
    ]);
  });
});
