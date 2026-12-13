import type { AwaitNewsUseCase } from '@/messaging/application/AwaitNewsUseCase';
import type { McpTool } from './McpTool';
import type { ToolCall } from './ToolCall';
import { toolSchema } from './toolResults';

// The `news` tool: a news request that a wake path inside the caller's session holds until the
// caller has news, answered with its counts and marking nothing (ADR 0044).
export class NewsToolHandler implements McpTool {
  readonly definition = {
    title: 'News',
    description:
      'For a wake path that runs inside your session, such as a hook or an extension; an agent uses wait instead. Holds the call until you have news, then returns how much, marking nothing. Returns news null when a newer news call of yours replaced it (replaced true: stop calling) or the daemon stops.',
    inputSchema: toolSchema({ type: 'object', properties: {}, additionalProperties: false }),
    outputSchema: toolSchema({
      type: 'object',
      properties: {
        news: {
          type: ['object', 'null'],
          properties: { unread: { type: 'integer' }, other: { type: 'integer' } },
          required: ['unread', 'other'],
        },
        replaced: { type: 'boolean' },
      },
      required: ['news', 'replaced'],
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  };

  constructor(private readonly awaitNews: AwaitNewsUseCase) {}

  handle(
    caller: string,
    _args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<Record<string, unknown>> {
    return this.awaitNews.execute({ agent: caller, token: call.token }, call.abort);
  }
}
