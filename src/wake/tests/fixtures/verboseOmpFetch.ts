// Run as its own process with BUN_CONFIG_VERBOSE_FETCH set: one call of the OMP extension's
// transport to a listener of this process, whose output the test reads whole. Bun prints a verbose
// fetch natively, which no spy in the test's own process can see.
import { callTool } from '@/wake/infrastructure/adapters/omp/ripple';

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: () =>
    new Response('event: message\ndata: {}\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    }),
});
const token = process.env.OMP_FIXTURE_TOKEN ?? '';
const reply = await callTool(
  { token, port: server.port ?? 0 },
  'agents',
  {},
  new AbortController().signal,
);
await server.stop(true);
// The test reads this verdict: a fetch that failed proves nothing about what it would print.
if (typeof reply !== 'object' || !('body' in reply)) {
  process.exit(1);
}
process.stdout.write('the call got its body\n');
