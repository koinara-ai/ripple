import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import type { HarnessConfigurationState } from '@/configuration/domain/value-objects/HarnessConfigurationState';

// Each agent's harness configuration: the file its harness reads its MCP servers from, in that
// harness's own format (ADR 0024). Writing changes only the agent's `ripple` entry.
export interface HarnessConfigurations {
  inspect(agent: DeclaredAgent): Promise<HarnessConfigurationState>;
  write(agent: DeclaredAgent, token: string): Promise<void>;
}
