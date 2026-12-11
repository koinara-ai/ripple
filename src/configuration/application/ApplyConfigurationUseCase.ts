import type { ConfigurationPlanningService } from '@/configuration/application/ConfigurationPlanningService';
import type { ConfigurationRequest } from '@/configuration/application/ConfigurationRequest';
import type { AgentRegistry } from '@/configuration/application/ports/AgentRegistry';
import type { ApplyProgress } from '@/configuration/application/ports/ApplyProgress';
import type { HarnessConfigurations } from '@/configuration/application/ports/HarnessConfigurations';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import { StepStopped } from '@/configuration/application/StepStopped';
import type { Plan } from '@/configuration/domain/value-objects/Plan';
import type { AgentStep, Step } from '@/configuration/domain/value-objects/Step';

// `ripple apply` (ADR 0024). A plan with a problem is refused whole, before any change. Otherwise
// each step runs after the one before it, so a new agent's configuration is written before the
// next agent is registered, and a new or rotated token goes from the daemon straight into the
// agent's harness configuration. A step that fails stops the run, with every earlier step done.
export class ApplyConfigurationUseCase {
  constructor(
    private readonly planning: ConfigurationPlanningService,
    private readonly agentRegistry: AgentRegistry,
    private readonly harnessConfigurations: HarnessConfigurations,
    private readonly skillCopies: SkillCopies,
  ) {}

  async execute(request: ConfigurationRequest, progress: ApplyProgress): Promise<void> {
    const plan = await this.planning.plan(request);
    if (plan.problems.length > 0) {
      progress.refused(plan.problems);
      return;
    }
    await this.runInOrder(plan, progress);
  }

  // Each step once the one before it is done, then the drift, or the step the run stopped at.
  private async runInOrder(plan: Plan, progress: ApplyProgress): Promise<void> {
    try {
      await plan.steps.reduce(async (previous, step) => {
        await previous;
        await this.run(step);
        progress.applied(step);
      }, Promise.resolve());
    } catch (error) {
      if (error instanceof StepStopped) {
        progress.stopped(error.failure);
        return;
      }
      throw error;
    }
    progress.finished(plan.drift);
  }

  private async run(step: Step): Promise<void> {
    try {
      await this.perform(step);
    } catch (error) {
      throw error instanceof StepStopped ? error : new StepStopped({ kind: 'failed', step, error });
    }
  }

  private async perform(step: Step): Promise<void> {
    switch (step.kind) {
      case 'register':
        return this.writeIssued(step, await this.agentRegistry.register(step.agent.name));
      case 'rotate':
        return this.writeIssued(step, await this.agentRegistry.rotate(step.agent.name));
      case 'rewrite':
        return this.rewrite(step);
      case 'install':
        return this.skillCopies.install(step.folder);
      case 'remove':
        return this.agentRegistry.remove(step.name);
    }
  }

  // Once the daemon has issued a token, the old one is revoked: a write that fails loses the
  // agent's only token, and only a rotation gives it another.
  private async writeIssued(step: AgentStep, token: string): Promise<void> {
    try {
      await this.harnessConfigurations.write(step.agent, token);
    } catch (error) {
      throw new StepStopped({ kind: 'tokenLost', step, error });
    }
  }

  // The file is read again, since it may have changed after the plan read it.
  private async rewrite(step: AgentStep): Promise<void> {
    const state = await this.harnessConfigurations.inspect(step.agent);
    if (state.kind === 'unreadable') {
      throw new StepStopped({ kind: 'unreadable', step, reason: state.reason });
    }
    await state.token.fold(
      () => {
        throw new StepStopped({ kind: 'tokenGone', step });
      },
      (held) => this.harnessConfigurations.write(step.agent, held),
    );
  }
}
