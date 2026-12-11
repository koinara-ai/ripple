import type { Database } from 'bun:sqlite';
import { AddAgentUseCase } from '../../messaging/application/AddAgentUseCase';
import { AuthenticateAgentUseCase } from '../../messaging/application/AuthenticateAgentUseCase';
import { ListAgentsUseCase } from '../../messaging/application/ListAgentsUseCase';
import { SqliteAgentRepository } from '../../messaging/infrastructure/adapters/SqliteAgentRepository';
import { AgentCommands } from '../../messaging/infrastructure/cli/AgentCommands';
import { AgentsToolHandler } from '../../messaging/infrastructure/mcp/AgentsToolHandler';
import { McpEndpoint } from '../../messaging/infrastructure/mcp/McpEndpoint';
import { OperatorController } from '../../messaging/infrastructure/operator/OperatorController';
import { DaemonClient } from './cli/DaemonClient';
import { DaemonRequestHandler } from './daemon/DaemonRequestHandler';
import type { OperatorToken } from './daemon/OperatorToken';
import { SqliteTransaction } from './sqlite/SqliteTransaction';

// The composition root. `ripple serve` builds the daemon's graph once; an operator command builds
// only a client of the daemon (ADR 0013).
export class Factory {
  static createDaemonRequestHandler(
    store: Database,
    operatorToken: OperatorToken,
    version: string,
  ): DaemonRequestHandler {
    const agentRepository = new SqliteAgentRepository(store);
    const transaction = new SqliteTransaction(store);
    const authenticateAgent = new AuthenticateAgentUseCase(agentRepository, transaction);
    const mcpEndpoint = new McpEndpoint(
      version,
      new AgentsToolHandler(new ListAgentsUseCase(agentRepository, transaction), version),
    );
    const operatorController = new OperatorController(
      operatorToken,
      version,
      new AddAgentUseCase(agentRepository, transaction),
    );
    return new DaemonRequestHandler({
      authenticateAgent: (token) => authenticateAgent.execute(token),
      serveMcp: (request, agentName) => mcpEndpoint.handle(request, agentName),
      serveOperator: (request) => operatorController.handle(request),
    });
  }

  static createAgentCommands(dataDirectory: string, port: number, version: string): AgentCommands {
    return new AgentCommands(new DaemonClient(dataDirectory, port, version));
  }
}
