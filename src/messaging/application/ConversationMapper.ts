import type { Conversation } from '@/messaging/domain/entities/Conversation';
import type { Message } from '@/messaging/domain/entities/Message';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type { ConversationEntryDto } from './ConversationEntryDto';
import type { MessageOutlineDto } from './MessageOutlineDto';

// Builds a conversation's entry in the conversations listing, as one of its two agents sees it.
export class ConversationMapper {
  static toEntry(conversation: Conversation, viewer: AgentName): ConversationEntryDto {
    return {
      conversation: conversation.id().toPrimitives(),
      with: conversation.otherAgentThan(viewer).toPrimitives(),
      first: ConversationMapper.toOutline(conversation.first()),
      latest: ConversationMapper.toOutline(conversation.latest()),
      count: conversation.count(),
      open: conversation.countOpenFor(viewer),
      has_result: conversation.hasResult(),
    };
  }

  private static toOutline(message: Message): MessageOutlineDto {
    const { id, sender, kind, sentAt } = message.toPrimitives();
    return { id, from: sender, kind, sent_at: sentAt };
  }
}
