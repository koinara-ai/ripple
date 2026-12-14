import { describe, expect, it } from 'bun:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { McpEndpoint } from '@/messaging/infrastructure/mcp/McpEndpoint';
import type { McpTool } from '@/messaging/infrastructure/mcp/McpTool';
import { toolSchema } from '@/messaging/infrastructure/mcp/toolResults';

type Era = 'modern' | 'legacy';

// One tool that records when it runs, beside the endpoint's tool-call callback, which records what
// it is handed: their order shows whether the callback ran before the tool.
const endpointRecording = () => {
  const order: string[] = [];
  const handed: unknown[] = [];
  const probe: McpTool = {
    definition: {
      title: 'Probe',
      description: 'Records that it ran.',
      inputSchema: toolSchema({ type: 'object', properties: {}, additionalProperties: false }),
      outputSchema: toolSchema({ type: 'object', properties: {} }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    handle: async () => {
      order.push('tool');
      return {};
    },
  };
  // It records after an await, as the daemon's recorder does inside a transaction: the tool runs
  // only once it has.
  const endpoint = new McpEndpoint('0.0.0', { probe }, async (agentName, _token, meta) => {
    await Promise.resolve();
    order.push('meta');
    handed.push([agentName, meta]);
  });
  return { endpoint, order, handed };
};

// A client of the endpoint itself, with no socket: every request goes to its handle as the
// daemon would pass it, authenticated as the builder.
const clientOf = async (endpoint: McpEndpoint, era: Era) => {
  const client = new Client(
    { name: 'ripple-test', version: '0.0.0' },
    era === 'modern'
      ? { versionNegotiation: { mode: { pin: '2026-07-28' } } }
      : { supportedProtocolVersions: ['2025-06-18'] },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://127.0.0.1/mcp'), {
      fetch: (input, init) => endpoint.handle(new Request(String(input), init), 'builder', 'rpl_t'),
    }),
  );
  return client;
};

describe("The MCP endpoint's tool-call metadata", () => {
  it.each<Era>(['modern', 'legacy'])(
    'hands each tool call its _meta before the tool runs, in the %s era',
    async (era) => {
      const { endpoint, order, handed } = endpointRecording();
      const client = await clientOf(endpoint, era);

      await client.callTool({
        name: 'probe',
        arguments: {},
        _meta: { 'ai.opencode/sessionID': 'ses_builder' },
      });
      await client.close();
      await endpoint.close();

      expect(order).toEqual(['meta', 'tool']);
      expect(handed).toEqual([
        ['builder', expect.objectContaining({ 'ai.opencode/sessionID': 'ses_builder' })],
      ]);
    },
  );
  it.each<Era>(['modern', 'legacy'])(
    'hands an empty record for a call with no _meta, in the %s era',
    async (era) => {
      const { endpoint, handed } = endpointRecording();
      const client = await clientOf(endpoint, era);

      await client.callTool({ name: 'probe', arguments: {} });
      await client.close();
      await endpoint.close();

      expect(handed).toEqual([['builder', {}]]);
    },
  );
});
