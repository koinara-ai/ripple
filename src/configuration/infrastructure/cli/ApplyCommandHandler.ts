import type { ApplyConfigurationUseCase } from '@/configuration/application/ApplyConfigurationUseCase';
import type { ApplyOutcome, StepFailure } from '@/configuration/application/ApplyOutcome';
import type {
  ConfigurationRequest,
  DriftHandling,
} from '@/configuration/application/ConfigurationRequest';
import type { PlanConfigurationUseCase } from '@/configuration/application/PlanConfigurationUseCase';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { Problem } from '@/configuration/domain/value-objects/Problem';
import type { Step } from '@/configuration/domain/value-objects/Step';
import type { Configuration } from '@/configuration/infrastructure/file/parseConfiguration';
import {
  CommandFailure,
  type CommandOutput,
  type ExitCode,
  stopSignals,
} from '@/shared/infrastructure/cli/CommandFailure';

// skillCopyPath: where a skill folder holds its copy, as the skill module lays it out.
type Wording = {
  configurationPath: string;
  version: string;
  skillCopyPath: (folder: string) => string;
};

// The run's own options, from the command line.
export type ApplyOptions = { rotations: readonly string[]; drift: DriftHandling };

const requestOf = (configuration: Configuration, options: ApplyOptions): ConfigurationRequest => ({
  agents: configuration.agents,
  skillFolders: configuration.skillFolders,
  ...options,
});

const keepingNewTokens = ', leaving out --rotate for each agent registered or rotated above.';

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const exitCodeOf = (failure: StepFailure): ExitCode => {
  if (failure.kind === 'interrupted') {
    return [...stopSignals].find(([signal]) => signal === failure.reason)?.[1] ?? 1;
  }
  return 'error' in failure && failure.error instanceof CommandFailure ? failure.error.exitCode : 1;
};

// `ripple apply [--dry-run]` (ADR 0024): words the plan, or what the apply did, for the operator.
export class ApplyCommandHandler {
  constructor(
    private readonly planConfiguration: PlanConfigurationUseCase,
    private readonly applyConfiguration: ApplyConfigurationUseCase,
    private readonly wording: Wording,
  ) {}

  async plan(configuration: Configuration, options: ApplyOptions): Promise<CommandOutput> {
    const plan = await this.planConfiguration.execute(requestOf(configuration, options));
    if (plan.problems.length > 0) {
      throw this.refusalOf(plan.problems);
    }
    return this.report(
      plan.steps.map((step) => this.describePlanned(step)),
      plan.drift,
    );
  }

  async apply(
    configuration: Configuration,
    options: ApplyOptions,
    interruption: AbortSignal,
  ): Promise<CommandOutput> {
    const outcome = await this.applyConfiguration.execute(
      requestOf(configuration, options),
      interruption,
    );
    return this.outcomeOf(outcome);
  }

  private outcomeOf(outcome: ApplyOutcome): CommandOutput {
    switch (outcome.kind) {
      case 'refused':
        throw this.refusalOf(outcome.problems);
      case 'stopped':
        throw this.stopOf(outcome.failure, outcome.applied);
      case 'finished':
        return this.report(
          outcome.applied.map((step) => this.describeDone(step)),
          outcome.drift,
        );
    }
  }

  // What was done stays done: the operator fixes the cause and applies again, which converges,
  // except for a token the daemon issued that never reached its file.
  private stopOf(failure: StepFailure, applied: readonly Step[]): CommandFailure {
    const lines = [...applied.map((step) => this.describeDone(step)), ...this.explainStop(failure)];
    return new CommandFailure(lines.join('\n'), exitCodeOf(failure));
  }

  // Every stop's advice keeps the run's options, without rotating again an agent it already gave a
  // new token.
  private explainStop(failure: StepFailure): string[] {
    const stoppedAt = `ripple apply stopped at "${this.describePlanned(failure.step)}"`;
    switch (failure.kind) {
      case 'failed':
        return [
          `${stoppedAt}: ${reasonOf(failure.error)}`,
          `Fix it, then run ripple apply again with the same options${keepingNewTokens}`,
        ];
      case 'tokenLost': {
        const { name } = failure.step.agent;
        return [
          `${stoppedAt}: ${reasonOf(failure.error)}`,
          failure.step.kind === 'register'
            ? `The daemon may have registered ${name} with a token that never reached its configuration.`
            : `The daemon may have given ${name} a new token that never reached its configuration, and then its old token no longer works.`,
          `Fix it, then run ripple apply again with the same options and --rotate ${name}${keepingNewTokens}`,
        ];
      }
      case 'unreadable':
        return [
          `${stoppedAt}: ripple apply cannot use ${failure.step.agent.harnessConfiguration}: ${failure.reason}.`,
          `Fix the file or move it away, then run ripple apply again with the same options${keepingNewTokens}`,
        ];
      case 'interrupted':
        return [
          `${stoppedAt}: interrupted by ${String(failure.reason)}.`,
          `Run ripple apply again with the same options to finish${keepingNewTokens}`,
        ];
      case 'tokenGone': {
        const { name } = failure.step.agent;
        return [
          `${stoppedAt}: the file no longer holds a token for ${name}.`,
          `Run ripple apply again with the same options and --rotate ${name} to give it a new one${keepingNewTokens}`,
        ];
      }
    }
  }

  private refusalOf(problems: readonly Problem[]): CommandFailure {
    const reasons = problems.map((problem) => this.explainRefusal(problem));
    return new CommandFailure([...reasons, 'ripple apply changed nothing.'].join('\n'), 1);
  }

  private explainRefusal(problem: Problem): string {
    const configurationPath = this.wording.configurationPath;
    switch (problem.kind) {
      case 'tokenLost':
        return `${problem.agent.name} is registered, but ${problem.agent.harnessConfiguration} holds no token for it: run ripple apply --rotate ${problem.agent.name} to give it a new one.`;
      case 'removed':
        return `${problem.agent.name} was removed, and a name is never reissued: declare another name in ${configurationPath}.`;
      case 'rotationUndeclared':
        return `--rotate ${problem.name} names no agent that ${configurationPath} declares.`;
      case 'sharedConfiguration':
        return `${problem.agent.name} and ${problem.sharedWith.name} would share one harness configuration, ${problem.realPath}, and overwrite each other's token: declare another mcp_config for ${problem.agent.name}.`;
      case 'unwritable':
        return `ripple apply cannot write ${problem.agent.harnessConfiguration} for ${problem.agent.name}: its user may not write the folder it goes in. Fix the permissions or declare another path.`;
      case 'unreadable':
        return `ripple apply cannot use ${problem.agent.harnessConfiguration} for ${problem.agent.name}: ${problem.reason}. Fix the file or move it away.`;
    }
  }

  private report(steps: readonly string[], drift: readonly string[]): CommandOutput {
    const driftLines = drift.map(
      (name) =>
        `${name} is active on the daemon but not declared in ${this.wording.configurationPath}: ripple apply --prune removes it.`,
    );
    const lines = [...(steps.length === 0 ? ['Nothing to change.'] : steps), ...driftLines];
    return { stdout: lines.map((line) => `${line}\n`).join(''), stderr: '' };
  }

  // A plugin agent's file holds its token alone, which its session reads as RIPPLE_TOKEN (ADR 0030).
  private kept({ harness }: DeclaredAgent): string {
    return harness === 'plugin' ? 'token' : 'configuration';
  }

  private sessionAdvice({ harness }: DeclaredAgent, advice: string): string {
    return harness === 'plugin' ? advice : '';
  }

  private describeDone(step: Step): string {
    switch (step.kind) {
      case 'register':
        return `Registered ${step.agent.name} and wrote its ${this.kept(step.agent)} to ${step.agent.harnessConfiguration}${this.sessionAdvice(step.agent, ': give it to its session as RIPPLE_TOKEN')}.`;
      case 'rotate':
        return `Rotated the token of ${step.agent.name} and wrote it to ${step.agent.harnessConfiguration}${this.sessionAdvice(step.agent, ': give it to its session as RIPPLE_TOKEN')}.`;
      case 'rewrite':
        return `Updated ${step.agent.harnessConfiguration} for ${step.agent.name}.`;
      case 'install':
        return `Installed the ripple skill ${this.wording.version} at ${this.wording.skillCopyPath(step.folder)}.`;
      case 'remove':
        return `Removed ${step.name}.`;
    }
  }

  private describePlanned(step: Step): string {
    switch (step.kind) {
      case 'register':
        return `register ${step.agent.name} and write its ${this.kept(step.agent)} to ${step.agent.harnessConfiguration}${this.sessionAdvice(step.agent, ', for the RIPPLE_TOKEN of its session')}`;
      case 'rotate':
        return `rotate the token of ${step.agent.name} and write it to ${step.agent.harnessConfiguration}${this.sessionAdvice(step.agent, ', for the RIPPLE_TOKEN of its session')}`;
      case 'rewrite':
        return `update ${step.agent.harnessConfiguration} for ${step.agent.name}`;
      case 'install':
        return `install the ripple skill ${this.wording.version} at ${this.wording.skillCopyPath(step.folder)}`;
      case 'remove':
        return `remove ${step.name}`;
    }
  }
}
