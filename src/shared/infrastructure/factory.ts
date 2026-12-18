import type { Database } from 'bun:sqlite';
import { ApplyConfigurationUseCase } from '@/configuration/application/ApplyConfigurationUseCase';
import { ConfigurationPlanningService } from '@/configuration/application/ConfigurationPlanningService';
import { PlanConfigurationUseCase } from '@/configuration/application/PlanConfigurationUseCase';
import { FileHarnessConfigurations } from '@/configuration/infrastructure/adapters/FileHarnessConfigurations';
import { OperatorAgentRegistry } from '@/configuration/infrastructure/adapters/OperatorAgentRegistry';
import { ApplyCommandHandler } from '@/configuration/infrastructure/cli/ApplyCommandHandler';
import { ConfigCommandHandler } from '@/configuration/infrastructure/cli/ConfigCommandHandler';
import { ConfigurationFile } from '@/configuration/infrastructure/file/ConfigurationFile';
import type { Configuration, Home } from '@/configuration/infrastructure/file/parseConfiguration';
import { HookSet } from '@/messaging/domain/value-objects/HookSet';
import { BunCommandHooks } from '@/messaging/infrastructure/adapters/BunCommandHooks';
import { InProcessNewsSignal } from '@/messaging/infrastructure/adapters/InProcessNewsSignal';
import { QueuedAuditEvents } from '@/messaging/infrastructure/adapters/QueuedAuditEvents';
import { SqliteAgentRepository } from '@/messaging/infrastructure/adapters/SqliteAgentRepository';
import { SqliteContactRepository } from '@/messaging/infrastructure/adapters/SqliteContactRepository';
import { SqliteMessageRepository } from '@/messaging/infrastructure/adapters/SqliteMessageRepository';
import { SqliteRefusalRepository } from '@/messaging/infrastructure/adapters/SqliteRefusalRepository';
import { AgentCommandHandler } from '@/messaging/infrastructure/cli/AgentCommandHandler';
import {
  CallCommandHandler,
  type CallSettings,
} from '@/messaging/infrastructure/cli/CallCommandHandler';
import { describeHookChains } from '@/messaging/infrastructure/cli/describeHookChains';
import { HoldCommandHandler } from '@/messaging/infrastructure/cli/HoldCommandHandler';
import { HookCommandHandler } from '@/messaging/infrastructure/cli/HookCommandHandler';
import { InspectCommandHandler } from '@/messaging/infrastructure/cli/InspectCommandHandler';
import { WaitingCommandHandler } from '@/messaging/infrastructure/cli/WaitingCommandHandler';
import { WatchCommandHandler } from '@/messaging/infrastructure/cli/WatchCommandHandler';
import { MessagingFactory } from '@/messaging/infrastructure/MessagingFactory';
import { AcknowledgeToolHandler } from '@/messaging/infrastructure/mcp/AcknowledgeToolHandler';
import { AgentsToolHandler } from '@/messaging/infrastructure/mcp/AgentsToolHandler';
import { ConversationsToolHandler } from '@/messaging/infrastructure/mcp/ConversationsToolHandler';
import { deliveryHintsOf } from '@/messaging/infrastructure/mcp/deliveryHints';
import { InboxToolHandler } from '@/messaging/infrastructure/mcp/InboxToolHandler';
import { McpEndpoint } from '@/messaging/infrastructure/mcp/McpEndpoint';
import { NewsToolHandler } from '@/messaging/infrastructure/mcp/NewsToolHandler';
import { QuestionsToolHandler } from '@/messaging/infrastructure/mcp/QuestionsToolHandler';
import { ReadToolHandler } from '@/messaging/infrastructure/mcp/ReadToolHandler';
import { ReplyToolHandler } from '@/messaging/infrastructure/mcp/ReplyToolHandler';
import { SearchToolHandler } from '@/messaging/infrastructure/mcp/SearchToolHandler';
import { SendToolHandler } from '@/messaging/infrastructure/mcp/SendToolHandler';
import { WaitToolHandler } from '@/messaging/infrastructure/mcp/WaitToolHandler';
import { WithdrawToolHandler } from '@/messaging/infrastructure/mcp/WithdrawToolHandler';
import { OperatorController } from '@/messaging/infrastructure/operator/OperatorController';
import type { Transaction } from '@/shared/application/ports/Transaction';
import { Maybe } from '@/shared/domain/Maybe';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';
import { FileSkillCopies } from '@/skill/infrastructure/adapters/FileSkillCopies';
import { SkillCommandHandler } from '@/skill/infrastructure/cli/SkillCommandHandler';
import { skillText } from '@/skill/infrastructure/skillText';
import { FileOmpExtension } from '@/wake/infrastructure/adapters/omp/FileOmpExtension';
import { WakeCommandHandler } from '@/wake/infrastructure/cli/WakeCommandHandler';
import { ompExtensionText } from '@/wake/infrastructure/ompExtensionText';
import { WakeRoutes } from '@/wake/infrastructure/WakeRoutes';
import { wakeKinds } from '@/wake/infrastructure/wakeKinds';
import { DaemonClient } from './cli/DaemonClient';
import { DaemonRequestHandler } from './daemon/DaemonRequestHandler';
import type { DaemonSettings, Wake } from './daemon/daemonSettings';
import type { OperatorToken } from './daemon/OperatorToken';
import { SystemClock } from './SystemClock';
import { SqliteTransaction } from './sqlite/SqliteTransaction';

const noDaemonSettings: DaemonSettings = {
  port: Maybe.none(),
  dataDirectory: Maybe.none(),
  wake: [],
};

// The hooks a daemon serves, and the folder its command hooks run in: ripple.toml's (ADR 0025).
export type ServedHooks = { hookSet: HookSet; folder: string };

// The composition root. `ripple serve` builds the daemon's graph once; an operator command builds
// only a client of the daemon (ADR 0013).

export class Factory {
  // The hooks of a daemon served without a configuration file: the default hooks (ADR 0025).
  static defaultHooks(): HookSet {
    const creation = HookSet.create([]);
    if ('refusals' in creation) {
      throw new Error('The default hooks are invalid.');
    }
    return creation.hookSet;
  }

  // The lines `ripple serve` prints before it serves: the hooks of each gate (ADR 0025).
  static describeHooks(hookSet: HookSet): string[] {
    return describeHookChains(hookSet);
  }

  static createDaemonRequestHandler(
    store: Database,
    operatorToken: OperatorToken,
    version: string,
    wake: readonly Wake[],
    hooks: ServedHooks,
    // A test seam: an in-process test wraps the store's transaction to commit a change between
    // a request's transactions.
    transactionOf: (store: Database) => Transaction = (held) => new SqliteTransaction(held),
  ): DaemonRequestHandler {
    const clock = new SystemClock();
    const newsSignal = new InProcessNewsSignal(clock);
    // The wake routes the `wake` list binds, in its order (ADRs 0009, 0022, 0028, 0037), behind one
    // notifier: for each news it wakes an idle agent through the first route that reaches it. Every
    // agent's MCP request reports its delivery hints to every route, by its headers and, for a tool
    // call, by its metadata. The routes count news when they deliver, long after the graph is built,
    // so they can close over the count use case built from the service that holds the notifier.
    const routes = new WakeRoutes(
      wake.map((each) =>
        wakeKinds[each].bind((agent) => useCases.countNews.execute(agent.toPrimitives())),
      ),
    );
    const commandHooks = new BunCommandHooks({
      version,
      workingDirectory: hooks.folder,
      graceMs: 1_000,
      log: logLine,
    });
    const auditEvents = new QueuedAuditEvents(commandHooks, logLine);
    const useCases = MessagingFactory.createUseCases({
      agentRepository: new SqliteAgentRepository(store),
      contactRepository: new SqliteContactRepository(store),
      messageRepository: new SqliteMessageRepository(store),
      refusalRepository: new SqliteRefusalRepository(store),
      hookSet: hooks.hookSet,
      commandHooks,
      auditEvents,
      transaction: transactionOf(store),
      clock,
      newsSignal,
      notifier: routes,
      newsRequests: routes,
    });
    const hints = deliveryHintsOf(useCases.recordDeliveryHint, routes);
    const mcpEndpoint = new McpEndpoint(
      version,
      {
        agents: new AgentsToolHandler(useCases.listReachableAgents, version),
        send: new SendToolHandler(useCases.sendMessage),
        reply: new ReplyToolHandler(useCases.replyToMessage),
        inbox: new InboxToolHandler(useCases.listInbox),
        read: new ReadToolHandler(useCases.readMessages),
        acknowledge: new AcknowledgeToolHandler(useCases.acknowledgeMessages),
        questions: new QuestionsToolHandler(useCases.listQuestions),
        withdraw: new WithdrawToolHandler(useCases.withdrawQuestion),
        conversations: new ConversationsToolHandler(
          useCases.listConversations,
          useCases.listConversationMessages,
        ),
        search: new SearchToolHandler(useCases.searchMessages),
        wait: new WaitToolHandler(useCases.waitForNews),
        news: new NewsToolHandler(useCases.awaitNews),
      },
      hints.fromToolCall,
    );
    const operatorController = new OperatorController(operatorToken, version, {
      addAgent: useCases.addAgent,
      listAgents: useCases.listAgents,
      rotateAgentToken: useCases.rotateAgentToken,
      removeAgent: useCases.removeAgent,
      setContacts: useCases.setContacts,
      showContacts: useCases.showContacts,
      listInbox: useCases.listInbox,
      showMessage: useCases.showMessage,
      searchMessages: useCases.searchMessages,
      listMessages: useCases.listMessages,
      showConversation: useCases.showConversation,
      listHeldMessages: useCases.listHeldMessages,
      listWaiting: useCases.listWaiting,
      releaseHeldMessage: useCases.releaseHeldMessage,
      rejectHeldMessage: useCases.rejectHeldMessage,
      listHooks: useCases.listHooks,
    });
    return new DaemonRequestHandler({
      authenticateAgent: (token) => useCases.authenticateAgent.execute(token),
      markAgentSeen: (agentName) => useCases.markAgentSeen.execute(agentName),
      serveMcp: async (request, agentName, token) => {
        await hints.fromHeaders(agentName, token, request.headers);
        return mcpEndpoint.handle(request, agentName, token);
      },
      serveOperator: (request, keepOpen) => operatorController.handle(request, keepOpen),
      // The audit queues start no run once stopped, and drop what waits with one line per queue,
      // not one failure per event (ADR 0025, "Delivery").
      closeMcp: () => {
        auditEvents.stop();
        void commandHooks.endAll();
        newsSignal.stop();
        routes.close();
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

  static createHoldCommandHandler(
    dataDirectory: string,
    port: number,
    version: string,
  ): HoldCommandHandler {
    return new HoldCommandHandler(new DaemonClient(dataDirectory, port, version));
  }

  static createWaitingCommandHandler(
    dataDirectory: string,
    port: number,
    version: string,
  ): WaitingCommandHandler {
    return new WaitingCommandHandler(
      new DaemonClient(dataDirectory, port, version),
      new SystemClock(),
    );
  }

  static createHookCommandHandler(
    dataDirectory: string,
    port: number,
    version: string,
  ): HookCommandHandler {
    return new HookCommandHandler(new DaemonClient(dataDirectory, port, version));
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
    wake: readonly Wake[];
    configurationPath: string;
  }): ApplyCommandHandler {
    const agentRegistry = new OperatorAgentRegistry(
      new DaemonClient(settings.dataDirectory, settings.port, settings.version),
    );
    const harnessConfigurations = new FileHarnessConfigurations(
      `http://127.0.0.1:${settings.port}/mcp`,
      settings.wake.map((each) => wakeKinds[each]),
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
  // A hook's run is resolved on this process's own PATH (ADR 0025, "The reader").
  static readConfiguration(path: string, homeDirectory: string): Promise<Configuration> {
    return ConfigurationFile.read(path, Factory.homeOf(homeDirectory), process.env.PATH ?? '');
  }

  // The operator commands read --config's [daemon] alone, checking no program (ADR 0024).
  static readDaemonSettings(path: Maybe<string>, homeDirectory: string): Promise<DaemonSettings> {
    return path.fold(
      async () => noDaemonSettings,
      (file) => ConfigurationFile.readSettings(file, Factory.homeOf(homeDirectory)),
    );
  }

  // What `ripple serve` reads: --config's [daemon] and its hooks, which run in the file's folder.
  // Without a file it serves the default hooks, none of which runs a program (ADRs 0024, 0025).
  static async readServeSettings(
    path: Maybe<string>,
    homeDirectory: string,
  ): Promise<{ daemon: DaemonSettings; hooks: ServedHooks }> {
    return path.fold(
      async () => ({
        daemon: noDaemonSettings,
        hooks: { hookSet: Factory.defaultHooks(), folder: homeDirectory },
      }),
      async (file) => {
        const { daemon, hooks, directory } = await Factory.readConfiguration(file, homeDirectory);
        return { daemon, hooks: { hookSet: hooks, folder: directory } };
      },
    );
  }

  static createConfigCommandHandler(homeDirectory: string): ConfigCommandHandler {
    return new ConfigCommandHandler(Factory.homeOf(homeDirectory), process.env.PATH ?? '');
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

  // `ripple call` reads no operator file: only its token, the port and the hint variables (ADR 0045).
  static createCallCommandHandler(settings: CallSettings): CallCommandHandler {
    return new CallCommandHandler(settings);
  }

  static createSkillCommandHandler(version: string, homeDirectory: string): SkillCommandHandler {
    return new SkillCommandHandler(version, homeDirectory, new FileSkillCopies(skillText));
  }

  static createWakeCommandHandler(
    version: string,
    homeDirectory: string,
    environment: Readonly<Record<string, string | undefined>>,
  ): WakeCommandHandler {
    return new WakeCommandHandler(
      version,
      homeDirectory,
      environment,
      new FileOmpExtension(ompExtensionText),
    );
  }
}
