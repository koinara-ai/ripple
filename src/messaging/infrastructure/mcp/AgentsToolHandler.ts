import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ListAgentsUseCase } from '@/messaging/application/ListAgentsUseCase';
import { refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `agents` tool: who the caller is, the daemon's version, and every agent (ADR 0014, ADR 0019).
export class AgentsToolHandler {
  static readonly definition = {
    title: 'Agents',
    description:
      'Says which Ripple agent you are and the daemon version, and lists every agent with its status (active or removed).',
    inputSchema: toolSchema({ type: 'object', properties: {}, additionalProperties: false }),
    outputSchema: toolSchema({
      type: 'object',
      properties: {
        you: { type: 'string' },
        version: { type: 'string' },
        agents: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, status: { type: 'string' } },
            required: ['name', 'status'],
          },
        },
      },
      required: ['you', 'version', 'agents'],
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  };

  constructor(
    private readonly listAgents: ListAgentsUseCase,
    private readonly version: string,
  ) {}

  async handle(caller: string, args: Record<string, unknown>): Promise<CallToolResult> {
    try {
      refuseUnknownArguments(args, []);
      const agents = await this.listAgents.execute();
      return toolSuccess({ you: caller, version: this.version, agents });
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
