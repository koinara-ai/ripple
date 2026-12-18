import { AcknowledgeMessagesUseCase } from '@/messaging/application/AcknowledgeMessagesUseCase';
import { AddAgentUseCase } from '@/messaging/application/AddAgentUseCase';
import { AgentLookupService } from '@/messaging/application/AgentLookupService';
import { AuditService } from '@/messaging/application/AuditService';
import { AuthenticateAgentUseCase } from '@/messaging/application/AuthenticateAgentUseCase';
import { AwaitNewsUseCase } from '@/messaging/application/AwaitNewsUseCase';
import { CountNewsUseCase } from '@/messaging/application/CountNewsUseCase';
import { HeldMessageLookupService } from '@/messaging/application/HeldMessageLookupService';
import { HookGateService } from '@/messaging/application/HookGateService';
import { ListAgentsUseCase } from '@/messaging/application/ListAgentsUseCase';
import { ListConversationMessagesUseCase } from '@/messaging/application/ListConversationMessagesUseCase';
import { ListConversationsUseCase } from '@/messaging/application/ListConversationsUseCase';
import { ListHeldMessagesUseCase } from '@/messaging/application/ListHeldMessagesUseCase';
import { ListHooksUseCase } from '@/messaging/application/ListHooksUseCase';
import { ListInboxUseCase } from '@/messaging/application/ListInboxUseCase';
import { ListMessagesUseCase } from '@/messaging/application/ListMessagesUseCase';
import { ListQuestionsUseCase } from '@/messaging/application/ListQuestionsUseCase';
import { ListReachableAgentsUseCase } from '@/messaging/application/ListReachableAgentsUseCase';
import { ListWaitingUseCase } from '@/messaging/application/ListWaitingUseCase';
import { MarkAgentSeenUseCase } from '@/messaging/application/MarkAgentSeenUseCase';
import { MessageLookupService } from '@/messaging/application/MessageLookupService';
import { NewsService } from '@/messaging/application/NewsService';
import type { AuditEvents } from '@/messaging/application/ports/AuditEvents';
import type { CommandHooks } from '@/messaging/application/ports/CommandHooks';
import type { NewsRequests } from '@/messaging/application/ports/NewsRequests';
import type { NewsSignal } from '@/messaging/application/ports/NewsSignal';
import type { Notifier } from '@/messaging/application/ports/Notifier';
import { ReachLookupService } from '@/messaging/application/ReachLookupService';
import { ReadMessagesUseCase } from '@/messaging/application/ReadMessagesUseCase';
import { RecordDeliveryHintUseCase } from '@/messaging/application/RecordDeliveryHintUseCase';
import { RejectHeldMessageUseCase } from '@/messaging/application/RejectHeldMessageUseCase';
import { ReleaseHeldMessageUseCase } from '@/messaging/application/ReleaseHeldMessageUseCase';
import { RemoveAgentUseCase } from '@/messaging/application/RemoveAgentUseCase';
import { ReplyToMessageUseCase } from '@/messaging/application/ReplyToMessageUseCase';
import { RotateAgentTokenUseCase } from '@/messaging/application/RotateAgentTokenUseCase';
import { SearchMessagesUseCase } from '@/messaging/application/SearchMessagesUseCase';
import { SendMessageUseCase } from '@/messaging/application/SendMessageUseCase';
import { SetContactsUseCase } from '@/messaging/application/SetContactsUseCase';
import { ShowContactsUseCase } from '@/messaging/application/ShowContactsUseCase';
import { ShowConversationUseCase } from '@/messaging/application/ShowConversationUseCase';
import { ShowMessageUseCase } from '@/messaging/application/ShowMessageUseCase';
import { WaitForNewsUseCase } from '@/messaging/application/WaitForNewsUseCase';
import { WithdrawQuestionUseCase } from '@/messaging/application/WithdrawQuestionUseCase';
import type { AgentRepository } from '@/messaging/domain/repositories/AgentRepository';
import type { ContactRepository } from '@/messaging/domain/repositories/ContactRepository';
import type { MessageRepository } from '@/messaging/domain/repositories/MessageRepository';
import type { RefusalRepository } from '@/messaging/domain/repositories/RefusalRepository';
import type { HookSet } from '@/messaging/domain/value-objects/HookSet';
import type { Clock } from '@/shared/application/ports/Clock';
import type { Transaction } from '@/shared/application/ports/Transaction';

// What the messaging use cases run on: SQLite adapters in the daemon, in-memory ones in tests.
export type MessagingPorts = {
  agentRepository: AgentRepository;
  contactRepository: ContactRepository;
  messageRepository: MessageRepository;
  refusalRepository: RefusalRepository;
  // The hooks the daemon runs (ADR 0025): the defaults until ripple.toml declares more.
  hookSet: HookSet;
  // Where command hooks run, and where the operator learns of their failures (ADR 0025).
  commandHooks: CommandHooks;
  auditEvents: AuditEvents;
  transaction: Transaction;
  clock: Clock;
  newsSignal: NewsSignal;
  notifier: Notifier;
  newsRequests: NewsRequests;
};

// The one place each messaging use case is constructed. They share one news service, so every
// commit's news reaches the same signal and notifier (ADR 0008).
export class MessagingFactory {
  static createUseCases({
    agentRepository,
    contactRepository,
    messageRepository,
    refusalRepository,
    hookSet,
    commandHooks,
    auditEvents,
    transaction,
    clock,
    newsSignal,
    notifier,
    newsRequests,
  }: MessagingPorts) {
    const agentLookup = new AgentLookupService(agentRepository);
    const messageLookup = new MessageLookupService(messageRepository);
    const reachLookup = new ReachLookupService(contactRepository);
    const news = new NewsService(messageRepository, newsSignal, notifier, clock);
    const audit = new AuditService(hookSet, auditEvents);
    const gate = new HookGateService(
      hookSet,
      messageRepository,
      refusalRepository,
      clock,
      commandHooks,
      auditEvents,
    );
    const heldLookup = new HeldMessageLookupService(messageRepository);
    return {
      authenticateAgent: new AuthenticateAgentUseCase(agentRepository, transaction),
      markAgentSeen: new MarkAgentSeenUseCase(agentLookup, agentRepository, transaction, clock),
      countNews: new CountNewsUseCase(news, transaction),
      recordDeliveryHint: new RecordDeliveryHintUseCase(agentLookup, transaction),
      awaitNews: new AwaitNewsUseCase(agentLookup, newsRequests, transaction),
      listAgents: new ListAgentsUseCase(agentRepository, newsSignal, transaction, clock),
      listReachableAgents: new ListReachableAgentsUseCase(
        agentRepository,
        reachLookup,
        newsSignal,
        transaction,
        clock,
      ),
      addAgent: new AddAgentUseCase(agentRepository, transaction),
      setContacts: new SetContactsUseCase(agentLookup, contactRepository, transaction),
      showContacts: new ShowContactsUseCase(agentLookup, contactRepository, transaction),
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
        audit,
      ),
      listHeldMessages: new ListHeldMessagesUseCase(messageLookup, messageRepository, transaction),
      listWaiting: new ListWaitingUseCase(messageLookup, messageRepository, transaction),
      listHooks: new ListHooksUseCase(hookSet),
      releaseHeldMessage: new ReleaseHeldMessageUseCase(
        heldLookup,
        messageRepository,
        gate,
        transaction,
        clock,
        news,
        audit,
        reachLookup,
      ),
      rejectHeldMessage: new RejectHeldMessageUseCase(
        heldLookup,
        messageRepository,
        transaction,
        news,
        audit,
      ),
      sendMessage: new SendMessageUseCase(
        agentLookup,
        agentRepository,
        messageRepository,
        transaction,
        clock,
        news,
        reachLookup,
        gate,
        audit,
      ),
      replyToMessage: new ReplyToMessageUseCase(
        agentLookup,
        messageLookup,
        agentRepository,
        messageRepository,
        transaction,
        clock,
        news,
        gate,
        audit,
      ),
      listInbox: new ListInboxUseCase(agentLookup, messageLookup, messageRepository, transaction),
      readMessages: new ReadMessagesUseCase(
        agentLookup,
        messageLookup,
        messageRepository,
        transaction,
        news,
        audit,
      ),
      acknowledgeMessages: new AcknowledgeMessagesUseCase(
        agentLookup,
        messageLookup,
        messageRepository,
        transaction,
        clock,
        audit,
      ),
      listQuestions: new ListQuestionsUseCase(messageRepository, transaction),
      withdrawQuestion: new WithdrawQuestionUseCase(
        agentLookup,
        messageLookup,
        messageRepository,
        transaction,
        news,
      ),
      listConversations: new ListConversationsUseCase(
        messageLookup,
        messageRepository,
        transaction,
      ),
      listConversationMessages: new ListConversationMessagesUseCase(
        messageLookup,
        messageRepository,
        transaction,
      ),
      searchMessages: new SearchMessagesUseCase(
        agentLookup,
        messageLookup,
        messageRepository,
        transaction,
      ),
      waitForNews: new WaitForNewsUseCase(agentLookup, news, transaction, clock, audit),
      showMessage: new ShowMessageUseCase(messageRepository, transaction),
      listMessages: new ListMessagesUseCase(messageLookup, messageRepository, transaction),
      showConversation: new ShowConversationUseCase(messageRepository, transaction),
    };
  }
}
