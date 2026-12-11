import type { ConfigurationRequest } from '@/configuration/application/ConfigurationRequest';
import type { AgentRegistry } from '@/configuration/application/ports/AgentRegistry';
import type { HarnessConfigurations } from '@/configuration/application/ports/HarnessConfigurations';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import { planChanges, withDriftRemoved } from '@/configuration/domain/services/plan';
import type { Plan } from '@/configuration/domain/value-objects/Plan';

// Reads what is there now (the daemon's agents, each declared harness configuration and each skill
// copy) and plans what an apply would change. It changes nothing.
export class ConfigurationPlanningService {
  constructor(
    private readonly agentRegistry: AgentRegistry,
    private readonly harnessConfigurations: HarnessConfigurations,
    private readonly skillCopies: SkillCopies,
  ) {}

  async plan(request: ConfigurationRequest): Promise<Plan> {
    const [registered, agents, skillCopies] = await Promise.all([
      this.agentRegistry.list(),
      Promise.all(
        request.agents.map(async (agent) => ({
          agent,
          configuration: await this.harnessConfigurations.inspect(agent),
        })),
      ),
      Promise.all(
        request.skillFolders.map(async (folder) => ({
          folder,
          current: await this.skillCopies.isCurrent(folder),
        })),
      ),
    ]);
    const plan = planChanges({ agents, registered, skillCopies, rotations: request.rotations });
    return request.drift === 'removed' ? withDriftRemoved(plan) : plan;
  }
}
