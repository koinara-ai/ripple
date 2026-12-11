import { runCli } from './shared/infrastructure/cli/runCli';

process.exitCode = await runCli(process.argv.slice(2));
