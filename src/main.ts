import { version } from '../package.json' with { type: 'json' };

const usageErrorExitCode = 2;
const usage = 'usage: ripple --version\n';

const [firstArgument] = process.argv.slice(2);

if (firstArgument === '--version') {
  process.stdout.write(`${version}\n`);
} else {
  process.stderr.write(usage);
  process.exitCode = usageErrorExitCode;
}
