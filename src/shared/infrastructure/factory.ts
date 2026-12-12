import type { Database } from 'bun:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ApplyConfigurationUseCase } from '@/configuration/application/ApplyConfigurationUseCase';
import { ConfigurationPlanningService } from '@/configuration/application/ConfigurationPlanningService';
import { PlanConfigurationUseCase } from '@/configuration/application/PlanConfigurationUseCase';
import { FileHarnessConfigurations } from '@/configuration/infrastructure/adapters/FileHarnessConfigurations';
import { OperatorAgentRegistry } from '@/configuration/infrastructure/adapters/OperatorAgentRegistry';
import { ApplyCommandHandler } from '@/configuration/infrastructure/cli/ApplyCommandHandler';
import { ConfigCommandHandler } from '@/configuration/infrastructure/cli/ConfigCommandHandler';
import { ConfigurationFile } from '@/configuration/infrastructure/file/ConfigurationFile';
import type { Configuration, Home } from '@/configuration/infrastructure/file/parseConfiguration';
import { AcknowledgeMessagesUseCase } from '@/messaging/application/AcknowledgeMessagesUseCase';
import { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { AuthenticateAgentUseCase } from '@/messaging/application/AuthenticateAgentUseCase';
import { CountNewsUseCase } from '@/messaging/application/CountNewsUseCase';
import { ListAgentsUseCase } from '@/messaging/application/ListAgentsUseCase';
import { ListConversationMessagesUseCase } from '@/messaging/application/ListConversationMessagesUseCase';
import { ListConversationsUseCase } from '@/messaging/application/ListConversationsUseCase';
import { ListInboxUseCase } from '@/messaging/application/ListInboxUseCase';
import { ListMessagesUseCase } from '@/messaging/application/ListMessagesUseCase';
import { ListQuestionsUseCase } from '@/messaging/application/ListQuestionsUseCase';
import { MarkAgentSeenUseCase } from '@/messaging/application/MarkAgentSeenUseCase';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import type { NewsCountDto } from '@/messaging/application/NewsCountDto';
import { NewsService } from '@/messaging/application/NewsService';
import type { Notifier } from '@/messaging/application/ports/Notifier';
import { ReadMessagesUseCase } from '@/messaging/application/ReadMessagesUseCase';
import { RemoveAgentUseCase } from '@/messaging/application/RemoveAgentUseCase';
import { ReplyToMessageUseCase } from '@/messaging/application/ReplyToMessageUseCase';
import { RotateAgentTokenUseCase } from '@/messaging/application/RotateAgentTokenUseCase';
import { SearchMessagesUseCase } from '@/messaging/application/SearchMessagesUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { ShowConversationUseCase } from '@/messaging/application/ShowConversationUseCase';
import { ShowMessageUseCase } from '@/messaging/application/ShowMessageUseCase';
import { WaitForNewsUseCase } from '@/messaging/application/WaitForNewsUseCase';
import { WithdrawQuestionUseCase } from '@/messaging/application/WithdrawQuestionUseCase';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { ClaudeCodeHints } from '@/messaging/infrastructure/adapters/claude-code/ClaudeCodeHints';
import { ClaudeCodeNotifier } from '@/messaging/infrastructure/adapters/claude-code/ClaudeCodeNotifier';
import { SocketClaudeCodeInbox } from '@/messaging/infrastructure/adapters/claude-code/SocketClaudeCodeInbox';
import { HerdrHints } from '@/messaging/infrastructure/adapters/herdr/HerdrHints';
import { HerdrNotifier } from '@/messaging/infrastructure/adapters/herdr/HerdrNotifier';
import { SocketHerdrClient } from '@/messaging/infrastructure/adapters/herdr/SocketHerdrClient';
import { InProcessNewsSignal } from '@/messaging/infrastructure/adapters/InProcessNewsSignal';
import { SilentNotifier } from '@/messaging/infrastructure/adapters/SilentNotifier';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { AgentCommandHandler } from '@/messaging/infrastructure/cli/AgentCommandHandler';
import { InspectCommandHandler } from '@/messaging/infrastructure/cli/InspectCommandHandler';
import { WatchCommandHandler } from '@/messaging/infrastructure/cli/WatchCommandHandler';
import { AcknowledgeToolHandler } from '@/messaging/infrastructure/mcp/AcknowledgeToolHandler';
import { AgentsToolHandler } from '@/messaging/infrastructure/mcp/AgentsToolHandler';
import { ConversationsToolHandler } from '@/messaging/infrastructure/mcp/ConversationsToolHandler';
import { InboxToolHandler } from '@/messaging/infrastructure/mcp/InboxToolHandler';
import { McpEndpoint } from '@/messaging/infrastructure/mcp/McpEndpoint';
import { QuestionsToolHandler } from '@/messaging/infrastructure/mcp/QuestionsToolHandler';
import { ReadToolHandler } from '@/messaging/infrastructure/mcp/ReadToolHandler';
import { ReplyToolHandler } from '@/messaging/infrastructure/mcp/ReplyToolHandler';
import { SearchToolHandler } from '@/messaging/infrastructure/mcp/SearchToolHandler';
import { SendToolHandler } from '@/messaging/infrastructure/mcp/SendToolHandler';
import { WaitToolHandler } from '@/messaging/infrastructure/mcp/WaitToolHandler';
import { WithdrawToolHandler } from '@/messaging/infrastructure/mcp/WithdrawToolHandler';
import { OperatorController } from '@/messaging/infrastructure/operator/OperatorController';
import type { Maybe } from '@/shared/domain/Maybe';
import { FileSkillCopies } from '@/skill/infrastructure/adapters/FileSkillCopies';
import { SkillCommandHandler } from '@/skill/infrastructure/cli/SkillCommandHandler';
import { skillText } from '@/skill/infrastructure/skillText';
import { DaemonClient } from './cli/DaemonClient';
import { DaemonRequestHandler } from './daemon/DaemonRequestHandler';
import type { Wake } from './daemon/daemonSettings';
import type { OperatorToken } from './daemon/OperatorToken';
import { SystemClock } from './SystemClock';
import { SqliteTransaction } from './sqlite/SqliteTransaction';

// Herdr's own default: HERDR_SOCKET_PATH, else the socket under its config directory.
const defaultHerdrSocket = () =>
  process.env.HERDR_SOCKET_PATH ?? join(homedir(), '.config', 'herdr', 'herdr.sock');

// close ends what the wake path holds open, before the store closes on a stop (ADR 0013).
type WakeWiring = {
  notifier: Notifier;
  recordHint: (agentName: string, headers: Headers) => void;
  close: () => void;
};

// Each wake path's notifier and the hints it reads, which the agents' MCP requests report.
const wakeThrough = (
  wake: Wake,
  countNews: (agent: AgentName) => Promise<NewsCountDto>,
): WakeWiring => {
  switch (wake) {
    case 'herdr': {
      const hints = new HerdrHints();
      const notifier = new HerdrNotifier(
        hints,
        new SocketHerdrClient(defaultHerdrSocket()),
        countNews,
      );
      return {
        notifier,
        recordHint: (agentName, headers) => hints.record(agentName, headers),
        close: () => notifier.close(),
      };
    }
    case 'claude-code': {
      const hints = new ClaudeCodeHints();
      const notifier = new ClaudeCodeNotifier(hints, new SocketClaudeCodeInbox(), countNews);
      return {
        notifier,
        recordHint: (agentName, headers) => hints.record(agentName, headers),
        close: () => notifier.close(),
      };
    }
  }
};

// The composition root. `ripple serve` builds the daemon's graph once; an operator command builds
// only a client of the daemon (ADR 0013).
export class Factory {
  static createDaemonRequestHandler(
    store: Database,
    operatorToken: OperatorToken,
    version: string,
    wake: Maybe<Wake>,
  ): DaemonRequestHandler {
    const agentRepository = new SqliteAgentRepository(store);
    const messageRepository = new SqliteMessageRepository(store);
    const transaction = new SqliteTransaction(store);
    const clock = new SystemClock();
    const authenticateAgent = new AuthenticateAgentUseCase(agentRepository, transaction);
    const agentLookup = new AgentLookupService(agentRepository);
    const markAgentSeen = new MarkAgentSeenUseCase(
      agentLookup,
      agentRepository,
      transaction,
      clock,
    );
    const messageLookup = new MessageLookupService(messageRepository);
    const newsSignal = new InProcessNewsSignal(clock);
    // ADR 0022: with Herdr waking (--wake herdr, or wake = "herdr" under [daemon] with ripple
    // serve --config), each agent's MCP requests report its pane, and the Herdr notifier types a
    // pointer into it when news arrives while the agent is idle. ADR 0028: with Claude Code waking,
    // they report the session's inbox socket, and the Claude Code notifier posts the pointer there.
    // The notifier counts news when it delivers, long after the graph is built, so it can close
    // over the count use case built from the service that holds the notifier.
    const { notifier, recordHint, close } = wake.fold<WakeWiring>(
      () => ({
        notifier: new SilentNotifier(),
        recordHint: () => undefined,
        close: () => undefined,
      }),
      (wake) => wakeThrough(wake, (agent) => countNews.execute(agent.toPrimitives())),
    );
    const news = new NewsService(messageRepository, newsSignal, notifier, clock);
    const countNews = new CountNewsUseCase(news, transaction);
    const listAgents = new ListAgentsUseCase(agentRepository, newsSignal, transaction, clock);
    const listInbox = new ListInboxUseCase(
      agentLookup,
      messageLookup,
      messageRepository,
      transaction,
    );
    const searchMessages = new SearchMessagesUseCase(
      agentLookup,
      messageLookup,
      agentRepository,
      messageRepository,
      transaction,
    );
    const mcpEndpoint = new McpEndpoint(version, {
      agents: new AgentsToolHandler(listAgents, version),
      send: new SendToolHandler(
        new SendMessageUseCase(
          agentLookup,
          agentRepository,
          messageRepository,
          transaction,
          clock,
          news,
        ),
      ),
      reply: new ReplyToolHandler(
        new ReplyToMessageUseCase(
          agentLookup,
          messageLookup,
          agentRepository,
          messageRepository,
          transaction,
          clock,
          news,
        ),
      ),
      inbox: new InboxToolHandler(listInbox),
      read: new ReadToolHandler(
        new ReadMessagesUseCase(agentLookup, messageLookup, messageRepository, transaction, news),
      ),
      acknowledge: new AcknowledgeToolHandler(
        new AcknowledgeMessagesUseCase(
          agentLookup,
          messageLookup,
          messageRepository,
          transaction,
          clock,
        ),
      ),
      questions: new QuestionsToolHandler(new ListQuestionsUseCase(messageRepository, transaction)),
      withdraw: new WithdrawToolHandler(
        new WithdrawQuestionUseCase(
          agentLookup,
          messageLookup,
          messageRepository,
          transaction,
          news,
        ),
      ),
      conversations: new ConversationsToolHandler(
        new ListConversationsUseCase(messageLookup, messageRepository, transaction),
        new ListConversationMessagesUseCase(messageLookup, messageRepository, transaction),
      ),
      search: new SearchToolHandler(searchMessages),
      wait: new WaitToolHandler(new WaitForNewsUseCase(agentLookup, news, transaction, clock)),
    });
    const operatorController = new OperatorController(operatorToken, version, {
      addAgent: new AddAgentUseCase(agentRepository, transaction),
      listAgents,
      rotateAgentToken: new RotateAgentTokenUseCase(
        agentLookup,
        agentRepository,
        transaction,
        news,
      ),
      removeAgent: new RemoveAgentUseCase(
        agentLookup,
        agentRepository,
        messageRepository,
        transaction,
        news,
      ),
      listInbox,
      showMessage: new ShowMessageUseCase(messageRepository, transaction),
      searchMessages,
      listMessages: new ListMessagesUseCase(messageRepository, transaction),
      showConversation: new ShowConversationUseCase(messageRepository, transaction),
    });
    return new DaemonRequestHandler({
      authenticateAgent: (token) => authenticateAgent.execute(token),
      markAgentSeen: (agentName) => markAgentSeen.execute(agentName),
      serveMcp: (request, agentName, token) => {
        recordHint(agentName, request.headers);
        return mcpEndpoint.handle(request, agentName, token);
      },
      serveOperator: (request) => operatorController.handle(request),
      closeMcp: () => {
        newsSignal.stop();
        close();
        return mcpEndpoint.close();
      },
    });
  }

  static createAgentCommandHandler(
    dataDirectory: string,
    port: number,
    version: string,
  ): AgentCommandHandler {
    return new AgentCommandHandler(new DaemonClient(dataDirectory, port, version));
  }

  static createInspectCommandHandler(
    dataDirectory: string,
    port: number,
    version: string,
  ): InspectCommandHandler {
    return new InspectCommandHandler(new DaemonClient(dataDirectory, port, version));
  }

  // `ripple apply` reaches the daemon as every operator command does, and writes each harness
  // configuration with that daemon's MCP URL (ADR 0024).
  static createApplyCommandHandler(settings: {
    dataDirectory: string;
    port: number;
    version: string;
    wake: Maybe<Wake>;
    configurationPath: string;
  }): ApplyCommandHandler {
    const agentRegistry = new OperatorAgentRegistry(
      new DaemonClient(settings.dataDirectory, settings.port, settings.version),
    );
    const harnessConfigurations = new FileHarnessConfigurations(
      `http://127.0.0.1:${settings.port}/mcp`,
      settings.wake,
    );
    const skillCopies = new FileSkillCopies(skillText);
    const planning = new ConfigurationPlanningService(
      agentRegistry,
      harnessConfigurations,
      skillCopies,
    );
    return new ApplyCommandHandler(
      new PlanConfigurationUseCase(planning),
      new ApplyConfigurationUseCase(planning, agentRegistry, harnessConfigurations, skillCopies),
      {
        configurationPath: settings.configurationPath,
        version: settings.version,
        skillCopyPath: FileSkillCopies.pathOf,
      },
    );
  }

  // `ripple apply` and `ripple serve --config` need the file before they can build anything else.
  static readConfiguration(path: string, homeDirectory: string): Promise<Configuration> {
    return ConfigurationFile.read(path, Factory.homeOf(homeDirectory));
  }

  static createConfigCommandHandler(homeDirectory: string): ConfigCommandHandler {
    return new ConfigCommandHandler(Factory.homeOf(homeDirectory));
  }

  // The configuration file's "user" names the skill folders the skill module installs by default.
  private static homeOf(homeDirectory: string): Home {
    return { homeDirectory, userSkillFolders: FileSkillCopies.userFolders(homeDirectory) };
  }

  // The watch asks the daemon for new messages once a second (ADR 0029).
  static createWatchCommandHandler(
    dataDirectory: string,
    port: number,
    version: string,
  ): WatchCommandHandler {
    return new WatchCommandHandler(new DaemonClient(dataDirectory, port, version), 1_000);
  }

  static createSkillCommandHandler(version: string, homeDirectory: string): SkillCommandHandler {
    return new SkillCommandHandler(version, homeDirectory, new FileSkillCopies(skillText));
  }
}
