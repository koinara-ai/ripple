import type { ApplyOutcome, StepFailure } from '@/configuration/application/ApplyOutcome';
import type { ConfigurationPlanningService } from '@/configuration/application/ConfigurationPlanningService';
import type { ConfigurationRequest } from '@/configuration/application/ConfigurationRequest';
import type { AgentRegistry } from '@/configuration/application/ports/AgentRegistry';
import type { HarnessConfigurations } from '@/configuration/application/ports/HarnessConfigurations';
import type { SkillCopies } from '@/configuration/application/ports/SkillCopies';
import type { Plan } from '@/configuration/domain/value-objects/Plan';
import type { AgentStep, Step } from '@/configuration/domain/value-objects/Step';

// `ripple apply` (ADR 0024). A plan with a problem is refused whole, before any change. Otherwise
// each step runs after the one before it, so a new agent's configuration is written before the
// next agent is registered, and a new or rotated token goes from the daemon straight into the
// agent's harness configuration. A step that fails stops the run, with every earlier step done.
// An interruption lets the step under way finish, then stops the run before the next one.
export class ApplyConfigurationUseCase {
  constructor(
    private readonly planning: ConfigurationPlanningService,
    private readonly agentRegistry: AgentRegistry,
    private readonly harnessConfigurations: HarnessConfigurations,
    private readonly skillCopies: SkillCopies,
  ) {}

  async execute(request: ConfigurationRequest, interruption: AbortSignal): Promise<ApplyOutcome> {
    const plan = await this.planning.plan(request);
    if (plan.problems.length > 0) {
      return { kind: 'refused', problems: plan.problems };
    }
    return this.runInOrder(plan, interruption);
  }

  // Each step once the one before it is done, then the drift, or the step the run stopped at.
  private async runInOrder(plan: Plan, interruption: AbortSignal): Promise<ApplyOutcome> {
    const applied: Step[] = [];
    for (const step of plan.steps) {
      const failure = interruption.aborted
        ? ({ kind: 'interrupted', step, reason: interruption.reason } satisfies StepFailure)
        : await this.run(step);
      if (failure !== undefined) {
        return { kind: 'stopped', applied, failure };
      }
      applied.push(step);
    }
    return { kind: 'finished', applied, drift: plan.drift };
  }

  // What stopped the step, if anything: no step throws, whatever its adapter does.
  private async run(step: Step): Promise<StepFailure | undefined> {
    try {
      return await this.perform(step);
    } catch (error) {
      return { kind: 'failed', step, error };
    }
  }

  private async perform(step: Step): Promise<StepFailure | undefined> {
    switch (step.kind) {
      case 'register':
        return this.writeIssued(step, () => this.agentRegistry.register(step.agent.name));
      case 'rotate':
        return this.writeIssued(step, () => this.agentRegistry.rotate(step.agent.name));
      case 'rewrite':
        return this.rewrite(step);
      case 'install':
        return this.skillCopies.install(step.folder).then(() => undefined);
      case 'remove':
        return this.agentRegistry.remove(step.name).then(() => undefined);
    }
  }

  // Once the daemon is asked for a token, the old one may already be revoked: a request whose
  // answer is lost, or a write that fails, may lose the agent's only token, and only a rotation
  // gives it another.
  private async writeIssued(
    step: AgentStep,
    issue: () => Promise<string>,
  ): Promise<StepFailure | undefined> {
    try {
      await this.harnessConfigurations.write(step.agent, await issue());
      return undefined;
    } catch (error) {
      return { kind: 'tokenLost', step, error };
    }
  }

  // The file is read again, since it may have changed after the plan read it.
  private async rewrite(step: AgentStep): Promise<StepFailure | undefined> {
    const state = await this.harnessConfigurations.inspect(step.agent);
    if (state.kind === 'unreadable') {
      return { kind: 'unreadable', step, reason: state.reason };
    }
    return state.token.fold<Promise<StepFailure | undefined>>(
      () => Promise.resolve({ kind: 'tokenGone', step }),
      (held) => this.harnessConfigurations.write(step.agent, held).then(() => undefined),
    );
  }
}
