import {
  type AuthInfo,
  type CallToolResult,
  createMcpHandler,
  McpServer,
} from '@modelcontextprotocol/server';
import { AcknowledgeToolHandler } from './AcknowledgeToolHandler';
import { AgentsToolHandler } from './AgentsToolHandler';
import { ConversationsToolHandler } from './ConversationsToolHandler';
import { InboxToolHandler } from './InboxToolHandler';
import { QuestionsToolHandler } from './QuestionsToolHandler';
import { ReadToolHandler } from './ReadToolHandler';
import { ReplyToolHandler } from './ReplyToolHandler';
import { SearchToolHandler } from './SearchToolHandler';
import { SendToolHandler } from './SendToolHandler';
import type { ToolCall } from './ToolCall';
import type { toolSchema } from './toolResults';
import { WaitToolHandler } from './WaitToolHandler';
import { WithdrawToolHandler } from './WithdrawToolHandler';

type ToolHandler = {
  handle(caller: string, args: Record<string, unknown>, call: ToolCall): Promise<CallToolResult>;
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

type ToolRegistration = { name: string; definition: ToolDefinition; tool: ToolHandler };

export type McpTools = {
  agents: AgentsToolHandler;
  send: SendToolHandler;
  reply: ReplyToolHandler;
  inbox: InboxToolHandler;
  read: ReadToolHandler;
  acknowledge: AcknowledgeToolHandler;
  questions: QuestionsToolHandler;
  withdraw: WithdrawToolHandler;
  conversations: ConversationsToolHandler;
  search: SearchToolHandler;
  wait: WaitToolHandler;
};

// The agents' interface: MCP over Streamable HTTP, stateless, for both protocol eras (ADR 0003).
// The daemon authenticates the request first and passes the agent name in as the client id.
export class McpEndpoint {
  private readonly handler = createMcpHandler(() => this.createServer(), {
    onerror: (error) => console.error('ripple: MCP endpoint error:', error.message),
  });
  private answering: Promise<Response>[] = [];

  constructor(
    private readonly version: string,
    private readonly tools: McpTools,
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
    const registrations: ToolRegistration[] = [
      { name: 'agents', definition: AgentsToolHandler.definition, tool: this.tools.agents },
      { name: 'send', definition: SendToolHandler.definition, tool: this.tools.send },
      { name: 'reply', definition: ReplyToolHandler.definition, tool: this.tools.reply },
      { name: 'inbox', definition: InboxToolHandler.definition, tool: this.tools.inbox },
      { name: 'read', definition: ReadToolHandler.definition, tool: this.tools.read },
      {
        name: 'acknowledge',
        definition: AcknowledgeToolHandler.definition,
        tool: this.tools.acknowledge,
      },
      {
        name: 'questions',
        definition: QuestionsToolHandler.definition,
        tool: this.tools.questions,
      },
      { name: 'withdraw', definition: WithdrawToolHandler.definition, tool: this.tools.withdraw },
      {
        name: 'conversations',
        definition: ConversationsToolHandler.definition,
        tool: this.tools.conversations,
      },
      { name: 'search', definition: SearchToolHandler.definition, tool: this.tools.search },
      { name: 'wait', definition: WaitToolHandler.definition, tool: this.tools.wait },
    ];
    for (const { name, definition, tool } of registrations) {
      server.registerTool(name, definition, (args, context) => {
        const authInfo = this.authenticated(context.http?.authInfo);
        return tool.handle(authInfo.clientId, args, {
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
