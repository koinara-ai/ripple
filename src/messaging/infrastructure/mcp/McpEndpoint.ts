import { type CallToolResult, createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { AgentsToolHandler } from './AgentsToolHandler';
import { InboxToolHandler } from './InboxToolHandler';
import { SendToolHandler } from './SendToolHandler';
import type { toolSchema } from './toolResults';

type ToolHandler = {
  handle(caller: string, args: Record<string, unknown>): Promise<CallToolResult>;
};

// Every Ripple tool advertises raw JSON Schemas and its hints (ADRs 0014 and 0017).
type ToolDefinition = {
  title: string;
  description: string;
  inputSchema: ReturnType<typeof toolSchema>;
  outputSchema: ReturnType<typeof toolSchema>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint: boolean;
  };
};

export type McpTools = {
  agents: AgentsToolHandler;
  send: SendToolHandler;
  inbox: InboxToolHandler;
};

// The agents' interface: MCP over Streamable HTTP, stateless, for both protocol eras (ADR 0003).
// The daemon authenticates the request first and passes the agent name in as the client id.
export class McpEndpoint {
  private readonly handler = createMcpHandler(() => this.createServer(), {
    onerror: (error) => console.error('ripple: MCP endpoint error:', error.message),
  });

  constructor(
    private readonly version: string,
    private readonly tools: McpTools,
  ) {}

  handle(request: Request, agentName: string): Promise<Response> {
    return this.handler.fetch(request, {
      authInfo: { token: '', clientId: agentName, scopes: [] },
    });
  }

  // Ends the long-lived streams some harnesses keep open, so a graceful stop can finish.
  close(): Promise<void> {
    return this.handler.close();
  }

  private createServer(): McpServer {
    const server = new McpServer(
      { name: 'ripple', version: this.version },
      {
        instructions: [
          `Ripple ${this.version}: a shared inbox where agents send each other notes, questions, answers and results.`,
          'Load the ripple skill before using these tools. If it is missing, ask your operator to run ripple skill install.',
        ].join('\n'),
      },
    );
    this.register(server, 'agents', AgentsToolHandler.definition, this.tools.agents);
    this.register(server, 'send', SendToolHandler.definition, this.tools.send);
    this.register(server, 'inbox', InboxToolHandler.definition, this.tools.inbox);
    return server;
  }

  private register(server: McpServer, name: string, definition: ToolDefinition, tool: ToolHandler) {
    server.registerTool(name, definition, (args, context) =>
      tool.handle(this.callerOf(context.http?.authInfo?.clientId), args),
    );
  }

  private callerOf(clientId: string | undefined): string {
    if (clientId === undefined || clientId === '') {
      throw new Error('An MCP request reached a tool without an authenticated agent');
    }
    return clientId;
  }
}
