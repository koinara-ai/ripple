import { describe, expect, it, mock } from 'bun:test';
import { ApplyConfigurationUseCase } from '@/configuration/application/ApplyConfigurationUseCase';
import { ConfigurationPlanningService } from '@/configuration/application/ConfigurationPlanningService';
import type { ConfigurationRequest } from '@/configuration/application/ConfigurationRequest';
import { PlanConfigurationUseCase } from '@/configuration/application/PlanConfigurationUseCase';
import type { AgentRegistry } from '@/configuration/application/ports/AgentRegistry';
import type { HarnessConfigurations } from '@/configuration/application/ports/HarnessConfigurations';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { HarnessConfigurationState } from '@/configuration/domain/value-objects/HarnessConfigurationState';
import type { RegisteredAgent } from '@/configuration/domain/value-objects/RegisteredAgent';
import { ApplyCommandHandler } from '@/configuration/infrastructure/cli/ApplyCommandHandler';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';

const coordinator: DeclaredAgent = {
  name: 'coordinator',
  harness: 'claude-code',
  harnessConfiguration: '/work/.ripple/coordinator.mcp.json',
};

const builder: DeclaredAgent = {
  name: 'builder-1',
  harness: 'opencode',
  harnessConfiguration: '/app/opencode.json',
};

const nothingDeclared: ConfigurationRequest = {
  agents: [],
  skillFolders: [],
  rotations: [],
  drift: 'reported',
};

// The handler takes the file's configuration and the run's options; these tests write both as
// one request.
const split = (request: ConfigurationRequest) =>
  [
    {
      daemon: {
        port: Maybe.none<number>(),
        dataDirectory: Maybe.none<string>(),
        wake: [],
      },
      agents: [...request.agents],
      skillFolders: [...request.skillFolders],
      hooks: hookSetOf([]),
      directory: '/work/team',
    },
    { rotations: request.rotations, drift: request.drift },
  ] as const;

const planWith = (handler: ApplyCommandHandler, request: ConfigurationRequest) =>
  handler.plan(...split(request));

const applyWith = (
  handler: ApplyCommandHandler,
  request: ConfigurationRequest,
  interruption = new AbortController().signal,
) => handler.apply(...split(request), interruption);

const heldBy = (agent: DeclaredAgent, token: Maybe<string>): HarnessConfigurationState => ({
  kind: 'readable',
  token,
  current: false,
  writable: true,
  realPath: agent.harnessConfiguration,
});

type World = {
  registered?: RegisteredAgent[];
  token?: Maybe<string>;
  current?: boolean;
  currentSkillFolders?: string[];
};

const handlerFor = (world: World = {}) => {
  const agentRegistry = {
    list: mock(() => Promise.resolve(world.registered ?? [])),
    register: mock((_name: string) => Promise.resolve('rpl_new')),
    rotate: mock((_name: string) => Promise.resolve('rpl_rotated')),
    remove: mock((_name: string) => Promise.resolve()),
  } satisfies AgentRegistry;
  const harnessConfigurations = {
    inspect: mock(
      (agent: DeclaredAgent): Promise<HarnessConfigurationState> =>
        Promise.resolve({
          kind: 'readable',
          token: world.token ?? Maybe.none<string>(),
          current: world.current ?? false,
          writable: true,
          realPath: agent.harnessConfiguration,
        }),
    ),
    write: mock((_agent: DeclaredAgent, _token: string) => Promise.resolve()),
  } satisfies HarnessConfigurations;
  const skillCopies = {
    isCurrent: mock((folder: string) =>
      Promise.resolve((world.currentSkillFolders ?? []).includes(folder)),
    ),
    install: mock((_folder: string) => Promise.resolve()),
  } satisfies SkillCopies;
  const planning = new ConfigurationPlanningService(
    agentRegistry,
    harnessConfigurations,
    skillCopies,
  );
  const handler = new ApplyCommandHandler(
    new PlanConfigurationUseCase(planning),
    new ApplyConfigurationUseCase(planning, agentRegistry, harnessConfigurations, skillCopies),
    {
      configurationPath: 'ripple.toml',
      version: '1.2.3',
      skillCopyPath: (folder) => `${folder}/ripple/SKILL.md`,
    },
  );
  return { handler, agentRegistry, harnessConfigurations, skillCopies };
};

describe('ripple apply', () => {
  const sessionAgent: DeclaredAgent = {
    name: 'planner',
    harness: 'plugin',
    harnessConfiguration: '/work/planner.token',
  };

  it('tells the operator where the token of a plugin agent goes, in a dry run and when applied', async () => {
    const { handler } = handlerFor();
    const request = { ...nothingDeclared, agents: [sessionAgent] };

    const planned = await planWith(handler, request);
    const applied = await applyWith(handler, request);

    expect(planned.stdout).toBe(
      'register planner and write its token to /work/planner.token, for the RIPPLE_TOKEN of its session\n',
    );
    expect(applied.stdout).toBe(
      'Registered planner and wrote its token to /work/planner.token: give it to its session as RIPPLE_TOKEN.\n',
    );
  });

  it('tells the same of a rotated token of a plugin agent', async () => {
    const { handler } = handlerFor({
      registered: [{ name: 'planner', status: 'active' }],
      token: Maybe.some('rpl_old'),
    });

    const applied = await applyWith(handler, {
      ...nothingDeclared,
      agents: [sessionAgent],
      rotations: ['planner'],
    });

    const planned = await planWith(handler, {
      ...nothingDeclared,
      agents: [sessionAgent],
      rotations: ['planner'],
    });

    expect(planned.stdout).toBe(
      'rotate the token of planner and write it to /work/planner.token, for the RIPPLE_TOKEN of its session\n',
    );
    expect(applied.stdout).toBe(
      'Rotated the token of planner and wrote it to /work/planner.token: give it to its session as RIPPLE_TOKEN.\n',
    );
  });

  it('says there is nothing to change in a dry run of a setup that matches', async () => {
    const { handler } = handlerFor();

    const output = await planWith(handler, nothingDeclared);

    expect(output).toEqual({ stdout: 'Nothing to change.\n', stderr: '' });
  });

  it('prints one line per step of a dry run, in order', async () => {
    const { handler } = handlerFor({
      registered: [
        { name: 'coordinator', status: 'active' },
        { name: 'builder-1', status: 'active' },
        { name: 'stray', status: 'active' },
      ],
      token: Maybe.some('rpl_old'),
    });

    const output = await planWith(handler, {
      agents: [
        coordinator,
        builder,
        { ...coordinator, name: 'reviewer', harnessConfiguration: '/work/r.json' },
      ],
      skillFolders: ['/home/ada/.agents/skills'],
      rotations: ['builder-1'],
      drift: 'removed',
    });

    expect(output.stdout).toBe(
      [
        'update /work/.ripple/coordinator.mcp.json for coordinator',
        'rotate the token of builder-1 and write it to /app/opencode.json',
        'register reviewer and write its configuration to /work/r.json',
        'install the ripple skill 1.2.3 at /home/ada/.agents/skills/ripple/SKILL.md',
        'remove stray',
        '',
      ].join('\n'),
    );
  });

  it('reports drift in a dry run, saying that --prune removes it', async () => {
    const { handler } = handlerFor({ registered: [{ name: 'stray', status: 'active' }] });

    const output = await planWith(handler, nothingDeclared);

    expect(output.stdout).toBe(
      'Nothing to change.\nstray is active on the daemon but not declared in ripple.toml: ripple apply --prune removes it.\n',
    );
  });

  it('refuses an apply with problems, one line each, and changes nothing', async () => {
    const { handler, agentRegistry, harnessConfigurations, skillCopies } = handlerFor({
      registered: [
        { name: 'coordinator', status: 'active' },
        { name: 'builder-1', status: 'removed' },
      ],
    });

    const applying = applyWith(handler, {
      agents: [coordinator, builder, { ...builder, name: 'reviewer', harnessConfiguration: '/r' }],
      skillFolders: ['/home/ada/.agents/skills'],
      rotations: ['builder-9'],
      drift: 'removed',
    });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'coordinator is registered, but /work/.ripple/coordinator.mcp.json holds no token for it: run ripple apply --rotate coordinator to give it a new one.',
        'builder-1 was removed, and a name is never reissued: declare another name in ripple.toml.',
        '--rotate builder-9 names no agent that ripple.toml declares.',
        'ripple apply changed nothing.',
      ].join('\n'),
    });
    expect(agentRegistry.register).not.toHaveBeenCalled();
    expect(agentRegistry.remove).not.toHaveBeenCalled();
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
    expect(skillCopies.install).not.toHaveBeenCalled();
  });

  it('refuses, in a dry run, a configuration it cannot read, saying why', async () => {
    const { handler, harnessConfigurations } = handlerFor();
    harnessConfigurations.inspect.mockImplementation(() =>
      Promise.resolve({ kind: 'unreadable', reason: 'it is not a JSON object' }),
    );

    const planning = planWith(handler, { ...nothingDeclared, agents: [builder] });

    await expect(planning).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'ripple apply cannot use /app/opencode.json for builder-1: it is not a JSON object. Fix the file or move it away.',
        'ripple apply changed nothing.',
      ].join('\n'),
    });
  });

  it('refuses a configuration in a folder its user cannot write, saying so', async () => {
    const { handler, agentRegistry, harnessConfigurations } = handlerFor();
    harnessConfigurations.inspect.mockImplementation((agent) =>
      Promise.resolve({ ...heldBy(agent, Maybe.none()), writable: false }),
    );

    const applying = applyWith(handler, { ...nothingDeclared, agents: [builder] });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'ripple apply cannot write /app/opencode.json for builder-1: its user may not write the folder it goes in. Fix the permissions or declare another path.',
        'ripple apply changed nothing.',
      ].join('\n'),
    });
    expect(agentRegistry.register).not.toHaveBeenCalled();
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
  });

  it('refuses two agents whose configurations are one real file, naming both', async () => {
    const { handler, agentRegistry, harnessConfigurations } = handlerFor();
    harnessConfigurations.inspect.mockImplementation((agent) =>
      Promise.resolve({ ...heldBy(agent, Maybe.none()), realPath: '/real/opencode.json' }),
    );

    const applying = applyWith(handler, { ...nothingDeclared, agents: [coordinator, builder] });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        "builder-1 and coordinator would share one harness configuration, /real/opencode.json, and overwrite each other's token: declare another mcp_config for builder-1.",
        'ripple apply changed nothing.',
      ].join('\n'),
    });
    expect(agentRegistry.register).not.toHaveBeenCalled();
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
  });

  it('runs each step and prints what it did', async () => {
    const { handler, agentRegistry, harnessConfigurations, skillCopies } = handlerFor({
      registered: [
        { name: 'coordinator', status: 'active' },
        { name: 'builder-1', status: 'active' },
        { name: 'stray', status: 'active' },
      ],
      token: Maybe.some('rpl_old'),
    });
    const reviewer = { ...coordinator, name: 'reviewer', harnessConfiguration: '/work/r.json' };

    const output = await applyWith(handler, {
      agents: [coordinator, builder, reviewer],
      skillFolders: ['/home/ada/.agents/skills'],
      rotations: ['builder-1'],
      drift: 'removed',
    });

    expect(output).toEqual({
      stdout: [
        'Updated /work/.ripple/coordinator.mcp.json for coordinator.',
        'Rotated the token of builder-1 and wrote it to /app/opencode.json.',
        'Registered reviewer and wrote its configuration to /work/r.json.',
        'Installed the ripple skill 1.2.3 at /home/ada/.agents/skills/ripple/SKILL.md.',
        'Removed stray.',
        '',
      ].join('\n'),
      stderr: '',
    });
    expect(harnessConfigurations.write).toHaveBeenCalledWith(coordinator, 'rpl_old');
    expect(agentRegistry.rotate).toHaveBeenCalledWith('builder-1');
    expect(harnessConfigurations.write).toHaveBeenCalledWith(builder, 'rpl_rotated');
    expect(harnessConfigurations.write).toHaveBeenCalledWith(reviewer, 'rpl_new');
    expect(skillCopies.install).toHaveBeenCalledWith('/home/ada/.agents/skills');
    expect(agentRegistry.remove).toHaveBeenCalledWith('stray');
  });

  it('runs nothing when nothing is to change', async () => {
    const { handler, harnessConfigurations } = handlerFor({
      registered: [{ name: 'coordinator', status: 'active' }],
      token: Maybe.some('rpl_old'),
      current: true,
    });

    const output = await applyWith(handler, { ...nothingDeclared, agents: [coordinator] });

    expect(output).toEqual({ stdout: 'Nothing to change.\n', stderr: '' });
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
  });

  it('stops at a step that fails, saying what it did and what failed', async () => {
    const { handler, agentRegistry, skillCopies } = handlerFor({
      registered: [{ name: 'stray', status: 'active' }],
    });
    skillCopies.install.mockImplementation(() =>
      Promise.reject(new Error('EACCES: permission denied')),
    );

    const applying = applyWith(handler, {
      ...nothingDeclared,
      agents: [coordinator],
      skillFolders: ['/home/ada/.agents/skills'],
      drift: 'removed',
    });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'Registered coordinator and wrote its configuration to /work/.ripple/coordinator.mcp.json.',
        'ripple apply stopped at "install the ripple skill 1.2.3 at /home/ada/.agents/skills/ripple/SKILL.md": EACCES: permission denied',
        'Fix it, then run ripple apply again with the same options, leaving out --rotate for each agent registered or rotated above.',
      ].join('\n'),
    });
    expect(agentRegistry.remove).not.toHaveBeenCalled();
  });

  it("asks for a rotation when a registered agent's configuration cannot be written", async () => {
    const { handler, agentRegistry, harnessConfigurations } = handlerFor();
    harnessConfigurations.write
      .mockImplementationOnce(() => Promise.resolve())
      .mockImplementationOnce(() => Promise.reject(new Error('EACCES: permission denied')));

    const applying = applyWith(handler, {
      ...nothingDeclared,
      agents: [coordinator, builder, { ...builder, name: 'reviewer', harnessConfiguration: '/r' }],
    });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'Registered coordinator and wrote its configuration to /work/.ripple/coordinator.mcp.json.',
        'ripple apply stopped at "register builder-1 and write its configuration to /app/opencode.json": EACCES: permission denied',
        'The daemon may have registered builder-1 with a token that never reached its configuration.',
        'Fix it, then run ripple apply again with the same options and --rotate builder-1, leaving out --rotate for each agent registered or rotated above.',
      ].join('\n'),
    });
    expect(agentRegistry.register).not.toHaveBeenCalledWith('reviewer');
  });

  it('asks for a rotation when a rotated token cannot be written, saying the old one is gone', async () => {
    const { handler, harnessConfigurations } = handlerFor({
      registered: [{ name: 'coordinator', status: 'active' }],
      token: Maybe.some('rpl_old'),
    });
    harnessConfigurations.write.mockImplementation(() =>
      Promise.reject(new Error('EACCES: permission denied')),
    );

    const applying = applyWith(handler, {
      ...nothingDeclared,
      agents: [coordinator],
      rotations: ['coordinator'],
    });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'ripple apply stopped at "rotate the token of coordinator and write it to /work/.ripple/coordinator.mcp.json": EACCES: permission denied',
        'The daemon may have given coordinator a new token that never reached its configuration, and then its old token no longer works.',
        'Fix it, then run ripple apply again with the same options and --rotate coordinator, leaving out --rotate for each agent registered or rotated above.',
      ].join('\n'),
    });
  });

  it('asks for a rotation when a registration request fails', async () => {
    const { handler, agentRegistry } = handlerFor();
    agentRegistry.register.mockImplementation(() =>
      Promise.reject(new Error('The daemon closed the connection.')),
    );

    const applying = applyWith(handler, { ...nothingDeclared, agents: [builder] });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'ripple apply stopped at "register builder-1 and write its configuration to /app/opencode.json": The daemon closed the connection.',
        'The daemon may have registered builder-1 with a token that never reached its configuration.',
        'Fix it, then run ripple apply again with the same options and --rotate builder-1, leaving out --rotate for each agent registered or rotated above.',
      ].join('\n'),
    });
  });

  it('asks for a rotation when a rotation request fails, keeping its exit code', async () => {
    const { handler, agentRegistry } = handlerFor({
      registered: [{ name: 'coordinator', status: 'active' }],
      token: Maybe.some('rpl_old'),
    });
    agentRegistry.rotate.mockImplementation(() =>
      Promise.reject(new CommandFailure('Cannot reach the Ripple daemon at 127.0.0.1:7777.', 3)),
    );

    const applying = applyWith(handler, {
      ...nothingDeclared,
      agents: [coordinator],
      rotations: ['coordinator'],
    });

    await expect(applying).rejects.toMatchObject({
      exitCode: 3,
      message: [
        'ripple apply stopped at "rotate the token of coordinator and write it to /work/.ripple/coordinator.mcp.json": Cannot reach the Ripple daemon at 127.0.0.1:7777.',
        'The daemon may have given coordinator a new token that never reached its configuration, and then its old token no longer works.',
        'Fix it, then run ripple apply again with the same options and --rotate coordinator, leaving out --rotate for each agent registered or rotated above.',
      ].join('\n'),
    });
  });

  it('asks for a rotation when a configuration lost its token after the plan', async () => {
    const { handler, harnessConfigurations } = handlerFor({
      registered: [{ name: 'coordinator', status: 'active' }],
      token: Maybe.some('rpl_old'),
    });
    harnessConfigurations.inspect
      .mockImplementationOnce(() => Promise.resolve(heldBy(coordinator, Maybe.some('rpl_old'))))
      .mockImplementationOnce(() => Promise.resolve(heldBy(coordinator, Maybe.none())));

    const applying = applyWith(handler, { ...nothingDeclared, agents: [coordinator] });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'ripple apply stopped at "update /work/.ripple/coordinator.mcp.json for coordinator": the file no longer holds a token for coordinator.',
        'Run ripple apply again with the same options and --rotate coordinator to give it a new one, leaving out --rotate for each agent registered or rotated above.',
      ].join('\n'),
    });
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
  });

  it('stops with the reason when a configuration became unreadable after the plan', async () => {
    const { handler, harnessConfigurations } = handlerFor({
      registered: [{ name: 'coordinator', status: 'active' }],
      token: Maybe.some('rpl_old'),
    });
    harnessConfigurations.inspect
      .mockImplementationOnce(() => Promise.resolve(heldBy(coordinator, Maybe.some('rpl_old'))))
      .mockImplementationOnce(() =>
        Promise.resolve({ kind: 'unreadable', reason: 'it is not a JSON object' }),
      );

    const applying = applyWith(handler, { ...nothingDeclared, agents: [coordinator] });

    await expect(applying).rejects.toMatchObject({
      exitCode: 1,
      message: [
        'ripple apply stopped at "update /work/.ripple/coordinator.mcp.json for coordinator": ripple apply cannot use /work/.ripple/coordinator.mcp.json: it is not a JSON object.',
        'Fix the file or move it away, then run ripple apply again with the same options, leaving out --rotate for each agent registered or rotated above.',
      ].join('\n'),
    });
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
  });

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ])('stops before the next step when interrupted by %s, exiting %d', async (signal, exitCode) => {
    const { handler, agentRegistry } = handlerFor({
      registered: [
        { name: 'coordinator', status: 'active' },
        { name: 'builder-1', status: 'active' },
      ],
      token: Maybe.some('rpl_old'),
      current: true,
    });
    const interruption = new AbortController();
    agentRegistry.rotate.mockImplementationOnce(() => {
      interruption.abort(signal);
      return Promise.resolve('rpl_rotated');
    });

    const applying = applyWith(
      handler,
      {
        ...nothingDeclared,
        agents: [coordinator, builder],
        rotations: ['coordinator', 'builder-1'],
      },
      interruption.signal,
    );

    await expect(applying).rejects.toMatchObject({
      exitCode,
      message: [
        'Rotated the token of coordinator and wrote it to /work/.ripple/coordinator.mcp.json.',
        `ripple apply stopped at "rotate the token of builder-1 and write it to /app/opencode.json": interrupted by ${signal}.`,
        'Run ripple apply again with the same options to finish, leaving out --rotate for each agent registered or rotated above.',
      ].join('\n'),
    });
    expect(agentRegistry.rotate).not.toHaveBeenCalledWith('builder-1');
  });

  it('exits 1 when interrupted for a reason that is no signal it knows', async () => {
    const { handler } = handlerFor();
    const interruption = new AbortController();
    interruption.abort('SIGUSR1');

    const applying = applyWith(
      handler,
      { ...nothingDeclared, agents: [coordinator] },
      interruption.signal,
    );

    await expect(applying).rejects.toMatchObject({ exitCode: 1 });
  });

  it('keeps the words and exit code of a failure before the plan', async () => {
    const { handler, agentRegistry, harnessConfigurations } = handlerFor();
    const unreachable = new CommandFailure('Cannot reach the Ripple daemon.', 3);
    agentRegistry.list.mockImplementation(() => Promise.reject(unreachable));

    const applying = applyWith(handler, { ...nothingDeclared, agents: [coordinator] });

    await expect(applying).rejects.toBe(unreachable);
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
  });

  it('keeps the exit code of a step that fails as a command', async () => {
    const { handler, agentRegistry } = handlerFor({
      registered: [{ name: 'stray', status: 'active' }],
    });
    agentRegistry.remove.mockImplementation(() =>
      Promise.reject(new CommandFailure('Cannot reach the Ripple daemon.', 3)),
    );

    const applying = applyWith(handler, { ...nothingDeclared, drift: 'removed' });

    await expect(applying).rejects.toMatchObject({ exitCode: 3 });
  });
});
