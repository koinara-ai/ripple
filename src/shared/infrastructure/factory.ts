import type { Database } from 'bun:sqlite';
import { AddAgentUseCase } from '../../messaging/application/AddAgentUseCase';
import { AuthenticateAgentUseCase } from '../../messaging/application/AuthenticateAgentUseCase';
import { ListAgentsUseCase } from '../../messaging/application/ListAgentsUseCase';
import { RemoveAgentUseCase } from '../../messaging/application/RemoveAgentUseCase';
import { RotateAgentTokenUseCase } from '../../messaging/application/RotateAgentTokenUseCase';
import { SqliteAgentRepository } from '../../messaging/infrastructure/adapters/SqliteAgentRepository';
import { AgentCommandHandler } from '../../messaging/infrastructure/cli/AgentCommandHandler';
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
    const operatorController = new OperatorController(operatorToken, version, {
      addAgent: new AddAgentUseCase(agentRepository, transaction),
      listAgents: new ListAgentsUseCase(agentRepository, transaction),
      rotateAgentToken: new RotateAgentTokenUseCase(agentRepository, transaction),
      removeAgent: new RemoveAgentUseCase(agentRepository, transaction),
    });
    return new DaemonRequestHandler({
      authenticateAgent: (token) => authenticateAgent.execute(token),
      serveMcp: (request, agentName) => mcpEndpoint.handle(request, agentName),
      serveOperator: (request) => operatorController.handle(request),
      closeMcp: () => mcpEndpoint.close(),
    });
  }

  static createAgentCommandHandler(
    dataDirectory: string,
    port: number,
    version: string,
  ): AgentCommandHandler {
    return new AgentCommandHandler(new DaemonClient(dataDirectory, port, version));
  }
}
