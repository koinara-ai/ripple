import type { ListReachableAgentsUseCase } from '@/messaging/application/ListReachableAgentsUseCase';
import type { McpTool } from './McpTool';
import { toolSchema } from './toolResults';

// The `agents` tool: who the caller is, the daemon's version, and the agents it can send to with
// their presence (ADRs 0014, 0019, 0023 and 0042).
export class AgentsToolHandler implements McpTool {
  readonly definition = {
    title: 'Agents',
    description:
      "Says which Ripple agent you are and the daemon version, and lists you and the agents you can send to, each with its status (active or removed) and presence: last_seen_at, when it last called Ripple, to within a minute (left out if it never has), and waiting, whether it is in a wait now. now is the daemon's time.",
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
    private readonly listReachableAgents: ListReachableAgentsUseCase,
    private readonly version: string,
  ) {}

  async handle(caller: string): Promise<Record<string, unknown>> {
    const { now, agents } = await this.listReachableAgents.execute(caller);
    return { you: caller, version: this.version, now, agents };
  }
}
