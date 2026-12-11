import { describe, expect, it, mock } from 'bun:test';
import { ConfigurationPlanningService } from '@/configuration/application/ConfigurationPlanningService';
import { PlanConfigurationUseCase } from '@/configuration/application/PlanConfigurationUseCase';
import type { AgentRegistry } from '@/configuration/application/ports/AgentRegistry';
import type { HarnessConfigurations } from '@/configuration/application/ports/HarnessConfigurations';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { RegisteredAgent } from '@/configuration/domain/value-objects/RegisteredAgent';
import { Maybe } from '@/shared/domain/Maybe';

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

const registryListing = (agents: RegisteredAgent[]): AgentRegistry => ({
  list: mock(() => Promise.resolve(agents)),
  register: mock(() => Promise.resolve('rpl_new')),
  rotate: mock(() => Promise.resolve('rpl_rotated')),
  remove: mock(() => Promise.resolve()),
});

const configurationsHolding = (current: boolean): HarnessConfigurations => ({
  inspect: mock((agent: DeclaredAgent) =>
    Promise.resolve({
      kind: 'readable' as const,
      token: Maybe.some('rpl_old'),
      current,
      writable: true,
      realPath: agent.harnessConfiguration,
    }),
  ),
  write: mock(() => Promise.resolve()),
});

const skillCopiesWhere = (currentFolders: string[]): SkillCopies => ({
  isCurrent: mock((folder: string) => Promise.resolve(currentFolders.includes(folder))),
  install: mock(() => Promise.resolve()),
});

describe('Planning a configuration file', () => {
  it("plans from the daemon's agents, each agent's configuration and each skill folder", async () => {
    const useCase = new PlanConfigurationUseCase(
      new ConfigurationPlanningService(
        registryListing([{ name: 'coordinator', status: 'active' }]),
        configurationsHolding(false),
        skillCopiesWhere(['/home/ada/.claude/skills']),
      ),
    );

    const plan = await useCase.execute({
      agents: [coordinator, builder],
      skillFolders: ['/home/ada/.agents/skills', '/home/ada/.claude/skills'],
      rotations: [],
      drift: 'reported',
    });

    expect(plan).toEqual({
      steps: [
        { kind: 'rewrite', agent: coordinator },
        { kind: 'register', agent: builder },
        { kind: 'install', folder: '/home/ada/.agents/skills' },
      ],
      drift: [],
      problems: [],
    });
  });

  it("passes the run's rotations and pruning on to the plan", async () => {
    const useCase = new PlanConfigurationUseCase(
      new ConfigurationPlanningService(
        registryListing([
          { name: 'coordinator', status: 'active' },
          { name: 'stray', status: 'active' },
        ]),
        configurationsHolding(true),
        skillCopiesWhere([]),
      ),
    );

    const plan = await useCase.execute({
      agents: [coordinator],
      skillFolders: [],
      rotations: ['coordinator'],
      drift: 'removed',
    });

    expect(plan.steps).toEqual([
      { kind: 'rotate', agent: coordinator },
      { kind: 'remove', name: 'stray' },
    ]);
  });

  it('changes nothing while it plans', async () => {
    const agentRegistry = registryListing([
      { name: 'coordinator', status: 'active' },
      { name: 'stray', status: 'active' },
    ]);
    const harnessConfigurations = configurationsHolding(false);
    const skillCopies = skillCopiesWhere([]);
    const useCase = new PlanConfigurationUseCase(
      new ConfigurationPlanningService(agentRegistry, harnessConfigurations, skillCopies),
    );

    await useCase.execute({
      agents: [coordinator, builder],
      skillFolders: ['/home/ada/.agents/skills'],
      rotations: ['coordinator'],
      drift: 'removed',
    });

    expect(agentRegistry.register).not.toHaveBeenCalled();
    expect(agentRegistry.rotate).not.toHaveBeenCalled();
    expect(agentRegistry.remove).not.toHaveBeenCalled();
    expect(harnessConfigurations.write).not.toHaveBeenCalled();
    expect(skillCopies.install).not.toHaveBeenCalled();
  });
});
