import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ListAgentsUseCase } from '@/messaging/application/ListAgentsUseCase';
import { refuseUnknownArguments } from './toolArguments';
import { toolRefusal, toolSchema, toolSuccess } from './toolResults';

// The `agents` tool: who the caller is, the daemon's version, and every agent with its presence
// (ADRs 0014, 0019 and 0023).
export class AgentsToolHandler {
  static readonly definition = {
    title: 'Agents',
    description:
      "Says which Ripple agent you are and the daemon version, and lists every agent with its status (active or removed) and presence: last_seen_at, when it last called Ripple, to within a minute (left out if it never has), and waiting, whether it is in a wait now. now is the daemon's time.",
    inputSchema: toolSchema({ type: 'object', properties: {}, additionalProperties: false }),
    outputSchema: toolSchema({
      type: 'object',
      properties: {
        you: { type: 'string' },
        version: { type: 'string' },
        now: { type: 'string' },
        agents: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              status: { type: 'string' },
              last_seen_at: { type: 'string' },
              waiting: { type: 'boolean' },
            },
            required: ['name', 'status', 'waiting'],
          },
        },
      },
      required: ['you', 'version', 'now', 'agents'],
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
      const { now, agents } = await this.listAgents.execute();
      return toolSuccess({ you: caller, version: this.version, now, agents });
    } catch (error) {
      return toolRefusal(error);
    }
  }
}
