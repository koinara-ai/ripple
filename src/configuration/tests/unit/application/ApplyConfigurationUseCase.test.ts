import { describe, expect, it, mock } from 'bun:test';
import { ApplyConfigurationUseCase } from '@/configuration/application/ApplyConfigurationUseCase';
import { ConfigurationPlanningService } from '@/configuration/application/ConfigurationPlanningService';
import type { ConfigurationRequest } from '@/configuration/application/ConfigurationRequest';
import type { AgentRegistry } from '@/configuration/application/ports/AgentRegistry';
import type { ApplyProgress, StepFailure } from '@/configuration/application/ports/ApplyProgress';
import type { HarnessConfigurations } from '@/configuration/application/ports/HarnessConfigurations';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { HarnessConfigurationState } from '@/configuration/domain/value-objects/HarnessConfigurationState';
import type { Problem } from '@/configuration/domain/value-objects/Problem';
import type { RegisteredAgent } from '@/configuration/domain/value-objects/RegisteredAgent';
import type { Step } from '@/configuration/domain/value-objects/Step';
import { Maybe } from '@/shared/domain/Maybe';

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

const holding = (agent: DeclaredAgent, token: Maybe<string>): HarnessConfigurationState => ({
  kind: 'readable',
  token,
  current: false,
  writable: true,
  realPath: agent.harnessConfiguration,
});

type World = { registered?: RegisteredAgent[]; configuration?: HarnessConfigurationState };

const createUseCase = (world: World = {}) => {
  const agentRegistry = {
    list: mock(() => Promise.resolve(world.registered ?? [])),
    register: mock((_name: string) => Promise.resolve('rpl_new')),
    rotate: mock((_name: string) => Promise.resolve('rpl_rotated')),
    remove: mock((_name: string) => Promise.resolve()),
  } satisfies AgentRegistry;
  const harnessConfigurations = {
    inspect: mock(
      (agent: DeclaredAgent): Promise<HarnessConfigurationState> =>
        Promise.resolve(world.configuration ?? holding(agent, Maybe.none())),
    ),
    write: mock((_agent: DeclaredAgent, _token: string) => Promise.resolve()),
  } satisfies HarnessConfigurations;
  const skillCopies = {
    isCurrent: mock((_folder: string) => Promise.resolve(false)),
    install: mock((_folder: string) => Promise.resolve()),
  } satisfies SkillCopies;
  const progress = {
    refused: mock((_problems: readonly Problem[]) => undefined),
    applied: mock((_step: Step) => undefined),
    stopped: mock((_failure: StepFailure) => undefined),
    finished: mock((_drift: readonly string[]) => undefined),
  } satisfies ApplyProgress;
  const useCase = new ApplyConfigurationUseCase(
    new ConfigurationPlanningService(agentRegistry, harnessConfigurations, skillCopies),
    agentRegistry,
    harnessConfigurations,
    skillCopies,
  );
  return { agentRegistry, harnessConfigurations, skillCopies, progress, useCase };
};

const active = (name: string): RegisteredAgent => ({ name, status: 'active' });

const failure = new Error('EACCES: permission denied');

// A run nobody interrupts.
const going = new AbortController().signal;

describe('Applying a configuration file', () => {
  it('registers an agent, then writes its configuration with the new token', async () => {
    const { agentRegistry, harnessConfigurations, progress, useCase } = createUseCase();

    await useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    expect(agentRegistry.register).toHaveBeenCalledWith('builder-1');
    expect(harnessConfigurations.write).toHaveBeenCalledWith(builder, 'rpl_new');
    expect(progress.applied).toHaveBeenCalledWith({ kind: 'register', agent: builder });
  });

  it('rotates the token of an agent, then writes its configuration with it', async () => {
    const { agentRegistry, harnessConfigurations, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
    });

    await useCase.execute(
      { ...nothingDeclared, agents: [builder], rotations: ['builder-1'] },
      progress,
      going,
    );

    expect(agentRegistry.rotate).toHaveBeenCalledWith('builder-1');
    expect(harnessConfigurations.write).toHaveBeenCalledWith(builder, 'rpl_rotated');
  });

  it('rewrites the configuration of an agent with the token it holds', async () => {
    const { agentRegistry, harnessConfigurations, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
      configuration: holding(builder, Maybe.some('rpl_old')),
    });

    await useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    expect(harnessConfigurations.write).toHaveBeenCalledWith(builder, 'rpl_old');
    expect(agentRegistry.rotate).not.toHaveBeenCalled();
  });

  it('installs the skill in a folder', async () => {
    const { skillCopies, progress, useCase } = createUseCase();

    await useCase.execute(
      { ...nothingDeclared, skillFolders: ['/home/ada/.agents/skills'] },
      progress,
      going,
    );

    expect(skillCopies.install).toHaveBeenCalledWith('/home/ada/.agents/skills');
  });

  it('removes an undeclared agent when the drift is removed', async () => {
    const { agentRegistry, progress, useCase } = createUseCase({ registered: [active('stray')] });

    await useCase.execute({ ...nothingDeclared, drift: 'removed' }, progress, going);

    expect(agentRegistry.remove).toHaveBeenCalledWith('stray');
  });

  it('runs the steps in order, reporting each once it is done, then the drift', async () => {
    const { progress, useCase } = createUseCase({ registered: [active('stray')] });

    await useCase.execute(
      { ...nothingDeclared, agents: [builder], skillFolders: ['/home/ada/.agents/skills'] },
      progress,
      going,
    );

    expect(progress.applied.mock.calls).toEqual([
      [{ kind: 'register', agent: builder }],
      [{ kind: 'install', folder: '/home/ada/.agents/skills' }],
    ]);
    expect(progress.finished).toHaveBeenCalledWith(['stray']);
    expect(progress.stopped).not.toHaveBeenCalled();
  });

  it('refuses a plan with a problem whole, changing nothing', async () => {
    const { agentRegistry, harnessConfigurations, skillCopies, progress, useCase } = createUseCase({
      registered: [{ name: 'builder-1', status: 'removed' }, active('stray')],
    });

    await useCase.execute(
      {
        agents: [builder, { ...builder, name: 'reviewer', harnessConfiguration: '/r.json' }],
        skillFolders: ['/home/ada/.agents/skills'],
        rotations: [],
        drift: 'removed',
      },
      progress,
      going,
    );

    expect(progress.refused).toHaveBeenCalledWith([{ kind: 'removed', agent: builder }]);
    expect(progress.applied).not.toHaveBeenCalled();
    expect(progress.finished).not.toHaveBeenCalled();
    expect(agentRegistry.register).not.toHaveBeenCalled();
    expect(agentRegistry.remove).not.toHaveBeenCalled();
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
    expect(skillCopies.install).not.toHaveBeenCalled();
  });

  it('stops at the step that fails, after every earlier step and before any later one', async () => {
    const { agentRegistry, skillCopies, progress, useCase } = createUseCase({
      registered: [active('stray')],
    });
    skillCopies.install.mockImplementation(() => Promise.reject(failure));

    await useCase.execute(
      {
        ...nothingDeclared,
        agents: [builder],
        skillFolders: ['/home/ada/.agents/skills'],
        drift: 'removed',
      },
      progress,
      going,
    );

    expect(progress.applied.mock.calls).toEqual([[{ kind: 'register', agent: builder }]]);
    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'failed',
      step: { kind: 'install', folder: '/home/ada/.agents/skills' },
      error: failure,
    });
    expect(agentRegistry.remove).not.toHaveBeenCalled();
    expect(progress.finished).not.toHaveBeenCalled();
  });

  // The use case cannot tell a refusal from an answer lost after a commit, so it never trusts one.
  it('says a new token may be lost when a registration fails', async () => {
    const { agentRegistry, harnessConfigurations, progress, useCase } = createUseCase();
    const lost = new Error('The daemon closed the connection.');
    agentRegistry.register.mockImplementation(() => Promise.reject(lost));

    await useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'tokenLost',
      step: { kind: 'register', agent: builder },
      error: lost,
    });
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
    expect(progress.applied).not.toHaveBeenCalled();
  });

  it('says a new token was lost when its configuration cannot be written after a registration', async () => {
    const { harnessConfigurations, progress, useCase } = createUseCase();
    harnessConfigurations.write.mockImplementation(() => Promise.reject(failure));

    await useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'tokenLost',
      step: { kind: 'register', agent: builder },
      error: failure,
    });
  });

  it('says a new token was lost when its configuration cannot be written after a rotation', async () => {
    const { harnessConfigurations, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
    });
    harnessConfigurations.write.mockImplementation(() => Promise.reject(failure));

    await useCase.execute(
      { ...nothingDeclared, agents: [builder], rotations: ['builder-1'] },
      progress,
      going,
    );

    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'tokenLost',
      step: { kind: 'rotate', agent: builder },
      error: failure,
    });
  });

  it('asks for a rotation when the configuration lost its token after the plan', async () => {
    const { harnessConfigurations, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
    });
    harnessConfigurations.inspect
      .mockImplementationOnce(() => Promise.resolve(holding(builder, Maybe.some('rpl_old'))))
      .mockImplementationOnce(() => Promise.resolve(holding(builder, Maybe.none())));

    await useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'tokenGone',
      step: { kind: 'rewrite', agent: builder },
    });
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
  });

  it('stops with the reason when the configuration became unreadable after the plan', async () => {
    const { harnessConfigurations, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
    });
    harnessConfigurations.inspect
      .mockImplementationOnce(() => Promise.resolve(holding(builder, Maybe.some('rpl_old'))))
      .mockImplementationOnce(() =>
        Promise.resolve({ kind: 'unreadable', reason: 'it is not a JSON object' }),
      );

    await useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'unreadable',
      step: { kind: 'rewrite', agent: builder },
      reason: 'it is not a JSON object',
    });
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
  });

  it('stops at a rewrite it cannot write without saying the token was lost', async () => {
    const { harnessConfigurations, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
      configuration: holding(builder, Maybe.some('rpl_old')),
    });
    harnessConfigurations.write.mockImplementation(() => Promise.reject(failure));

    await useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'failed',
      step: { kind: 'rewrite', agent: builder },
      error: failure,
    });
  });

  it('says a new token may be lost when a rotation request fails', async () => {
    const { agentRegistry, harnessConfigurations, skillCopies, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
    });
    const lost = new Error('The daemon closed the connection.');
    agentRegistry.rotate.mockImplementation(() => Promise.reject(lost));

    await useCase.execute(
      {
        ...nothingDeclared,
        agents: [builder],
        skillFolders: ['/home/ada/.agents/skills'],
        rotations: ['builder-1'],
      },
      progress,
      going,
    );

    expect(agentRegistry.rotate).toHaveBeenCalledWith('builder-1');
    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'tokenLost',
      step: { kind: 'rotate', agent: builder },
      error: lost,
    });
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
    expect(skillCopies.install).not.toHaveBeenCalled();
  });

  it('runs no step when interrupted before the first', async () => {
    const { agentRegistry, harnessConfigurations, progress, useCase } = createUseCase();
    const interruption = new AbortController();
    interruption.abort('SIGTERM');

    await useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, interruption.signal);

    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'interrupted',
      step: { kind: 'register', agent: builder },
      reason: 'SIGTERM',
    });
    expect(agentRegistry.register).not.toHaveBeenCalled();
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
    expect(progress.finished).not.toHaveBeenCalled();
  });

  it('finishes the step under way when interrupted, then starts no other', async () => {
    const { agentRegistry, skillCopies, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
    });
    const interruption = new AbortController();
    agentRegistry.rotate.mockImplementation(() => {
      interruption.abort('SIGINT');
      return Promise.resolve('rpl_rotated');
    });

    await useCase.execute(
      {
        ...nothingDeclared,
        agents: [builder],
        skillFolders: ['/home/ada/.agents/skills'],
        rotations: ['builder-1'],
      },
      progress,
      interruption.signal,
    );

    expect(progress.applied.mock.calls).toEqual([[{ kind: 'rotate', agent: builder }]]);
    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'interrupted',
      step: { kind: 'install', folder: '/home/ada/.agents/skills' },
      reason: 'SIGINT',
    });
    expect(skillCopies.install).not.toHaveBeenCalled();
  });

  it('stops at a step that fails during an interruption for its failure, not the interruption', async () => {
    const { agentRegistry, progress, useCase } = createUseCase({
      registered: [active('builder-1')],
    });
    const interruption = new AbortController();
    const lost = new Error('The daemon closed the connection.');
    agentRegistry.rotate.mockImplementation(() => {
      interruption.abort('SIGINT');
      return Promise.reject(lost);
    });

    await useCase.execute(
      { ...nothingDeclared, agents: [builder], rotations: ['builder-1'] },
      progress,
      interruption.signal,
    );

    expect(progress.stopped).toHaveBeenCalledWith({
      kind: 'tokenLost',
      step: { kind: 'rotate', agent: builder },
      error: lost,
    });
  });

  it('finishes with its drift when interrupted during the last step', async () => {
    const { skillCopies, progress, useCase } = createUseCase({ registered: [active('stray')] });
    const interruption = new AbortController();
    skillCopies.install.mockImplementation(() => {
      interruption.abort('SIGTERM');
      return Promise.resolve();
    });

    await useCase.execute(
      { ...nothingDeclared, skillFolders: ['/home/ada/.agents/skills'] },
      progress,
      interruption.signal,
    );

    expect(progress.finished).toHaveBeenCalledWith(['stray']);
    expect(progress.stopped).not.toHaveBeenCalled();
  });

  it('lets a failure of its progress through', async () => {
    const { progress, useCase } = createUseCase();
    const broken = new Error('The progress failed.');
    progress.applied.mockImplementation(() => {
      throw broken;
    });

    const applying = useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    await expect(applying).rejects.toBe(broken);
    expect(progress.finished).not.toHaveBeenCalled();
  });

  it('lets a failure before the plan through, having changed nothing', async () => {
    const { agentRegistry, harnessConfigurations, progress, useCase } = createUseCase();
    const unreachable = new Error('Cannot reach the Ripple daemon.');
    agentRegistry.list.mockImplementation(() => Promise.reject(unreachable));

    const applying = useCase.execute({ ...nothingDeclared, agents: [builder] }, progress, going);

    await expect(applying).rejects.toBe(unreachable);
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
    expect(progress.refused).not.toHaveBeenCalled();
  });
});
