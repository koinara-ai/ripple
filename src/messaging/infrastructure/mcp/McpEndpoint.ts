import { type AuthInfo, createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';
import { callTool, type McpTool } from './McpTool';

// Every agent tool by its name, in the order tools/list advertises them.
export type McpTools = Record<string, McpTool>;

// What the daemon learns from each tool call before its tool runs: the call's `_meta`, whatever a
// harness put there, or an empty record, with the token the call came with, which must still be
// the agent's when the daemon records what it learns.
export type ToolCallMetadata = (
  agentName: string,
  token: string,
  meta: Readonly<Record<string, unknown>>,
) => Promise<void>;

// The agents' interface: MCP over Streamable HTTP, stateless, for both protocol eras (ADR 0003).
// The daemon authenticates the request first and passes the agent name in as the client id.
export class McpEndpoint {
  private readonly handler = createMcpHandler(() => this.createServer(), {
    // A fixed line: the SDK's message can quote the request, such as a header it rejected, and
    // JSON.parse quotes the word it stopped at, which may be a token (ADR 0015).
    onerror: () => logLine('ripple: the MCP endpoint could not serve a request.'),
  });
  private answering: Promise<Response>[] = [];

  constructor(
    private readonly version: string,
    private readonly tools: McpTools,
    private readonly onToolCall: ToolCallMetadata,
  ) {}

  async handle(request: Request, agentName: string, token: string): Promise<Response> {
    const answer = this.handler.fetch(request, {
      authInfo: { token, clientId: agentName, scopes: [] },
    });
    this.answering = [...this.answering, answer];
    try {
      return await answer;
    } finally {
      this.answering = this.answering.filter((pending) => pending !== answer);
    }
  }

  // A graceful stop first lets the 2026-era calls in flight answer, waits that were just ended
  // included, since closing the handler aborts them. A 2025-era call has its response stream before
  // its tool runs, and closing the handler leaves it alone: the listener's graceful stop waits for
  // it. Closing then ends the long-lived streams some harnesses keep open, so the stop can finish.
  async close(): Promise<void> {
    await Promise.allSettled(this.answering);
    await this.handler.close();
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
    for (const [name, tool] of Object.entries(this.tools)) {
      server.registerTool(name, tool.definition, async (args, context) => {
        const authInfo = this.authenticated(context.http?.authInfo);
        // Before the tool runs: a wait can last minutes.
        await this.onToolCall(authInfo.clientId, authInfo.token, context.mcpReq._meta ?? {});
        return callTool(tool, authInfo.clientId, args, {
          token: authInfo.token,
          abort: context.mcpReq.signal,
        });
      });
    }
    return server;
  }

  private authenticated(authInfo: AuthInfo | undefined): AuthInfo {
    if (authInfo === undefined || authInfo.clientId === '') {
      throw new Error('An MCP request reached a tool without an authenticated agent');
    }
    return authInfo;
  }
}
