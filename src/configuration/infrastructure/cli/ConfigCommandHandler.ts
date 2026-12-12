import { ConfigurationFile } from '@/configuration/infrastructure/file/ConfigurationFile';
import type { Home } from '@/configuration/infrastructure/file/parseConfiguration';
import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';

// `ripple config check`: the configuration file against its schema and rules, with no daemon
// (ADR 0024).
export class ConfigCommandHandler {
  constructor(private readonly home: Home) {}

  async check(path: string): Promise<CommandOutput> {
    await ConfigurationFile.read(path, this.home);
    return { stdout: `${path} is valid.\n`, stderr: '' };
  }
}
