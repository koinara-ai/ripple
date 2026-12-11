import type { ConfigurationPlanningService } from '@/configuration/application/ConfigurationPlanningService';
import type { ConfigurationRequest } from '@/configuration/application/ConfigurationRequest';
import type { Plan } from '@/configuration/domain/value-objects/Plan';

// `ripple apply --dry-run`: the plan, problems included, with nothing changed (ADR 0024).
export class PlanConfigurationUseCase {
  constructor(private readonly planning: ConfigurationPlanningService) {}

  execute(request: ConfigurationRequest): Promise<Plan> {
    return this.planning.plan(request);
  }
}
