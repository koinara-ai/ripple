import packageJson from '../package.json' with { type: 'json' };

const [command] = process.argv.slice(2);

if (command === '--version') {
  process.stdout.write(`${packageJson.version}\n`);
}
