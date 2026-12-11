import { ConfigurationFile } from '@/configuration/infrastructure/file/ConfigurationFile';
import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';

// `ripple config check`: the configuration file against its schema and rules, with no daemon
// (ADR 0024).
export class ConfigCommandHandler {
  constructor(private readonly homeDirectory: string) {}

  async check(path: string): Promise<CommandOutput> {
    await ConfigurationFile.read(path, this.homeDirectory);
    return { stdout: `${path} is valid.\n`, stderr: '' };
  }
}
