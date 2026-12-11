import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { AgentsToolHandler } from './AgentsToolHandler';
import { InboxToolHandler } from './InboxToolHandler';
import { SendToolHandler } from './SendToolHandler';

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
    server.registerTool('agents', AgentsToolHandler.definition, (args, context) =>
      this.tools.agents.handle(this.callerOf(context.http?.authInfo?.clientId), args),
    );
    server.registerTool('send', SendToolHandler.definition, (args, context) =>
      this.tools.send.handle(this.callerOf(context.http?.authInfo?.clientId), args),
    );
    server.registerTool('inbox', InboxToolHandler.definition, (args, context) =>
      this.tools.inbox.handle(this.callerOf(context.http?.authInfo?.clientId), args),
    );
    return server;
  }

  private callerOf(clientId: string | undefined): string {
    if (clientId === undefined || clientId === '') {
      throw new Error('An MCP request reached a tool without an authenticated agent');
    }
    return clientId;
  }
}
