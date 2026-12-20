import type {
  ConversationDetail,
  ConversationSummary,
  Message,
} from "@ai-tutor/shared";
import { forbidden, notFound } from "../../utils/errors.js";
import type { ConversationRepository } from "../../repositories/postgres/conversation.repository.js";
import type { MessageRepository } from "../../repositories/postgres/message.repository.js";
import type { ConversationRecord, ConversationWithMeta, MessageRecord, UserRecord } from "../../repositories/types.js";
import { truncateText } from "../../utils/text.js";

export function toMessageDto(record: MessageRecord): Message {
  return {
    id: record.id,
    conversationId: record.conversationId,
    role: record.role,
    content: record.content,
    status: record.status,
    clientMessageId: record.clientMessageId,
    retrievalMode: record.retrievalMode,
    courseId: record.courseId,
    sources: record.sources,
    metadata: record.metadata,
    createdAt: record.createdAt,
  };
}

export function toConversationSummary(record: ConversationWithMeta): ConversationSummary {
  return {
    id: record.id,
    title: record.title,
    courseId: record.courseId,
    retrievalMode: record.retrievalMode,
    messageCount: record.messageCount,
    preview: truncateText(record.preview.replace(/\s+/g, " ").trim(), 160),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastMessageAt: record.lastMessageAt,
  };
}

export class ConversationService {
  constructor(
    private readonly conversations: ConversationRepository,
    private readonly messages: MessageRepository,
  ) {}

  async list(user: UserRecord): Promise<ConversationSummary[]> {
    const rows = await this.conversations.listByUser(user.id);
    return rows.map(toConversationSummary);
  }

  async getOwned(user: UserRecord, conversationId: string): Promise<ConversationRecord> {
    const conversation = await this.conversations.findById(conversationId);
    // Return 404 (not 403) so conversation IDs cannot be enumerated across users.
    if (!conversation || conversation.userId !== user.id) {
      throw notFound("Conversation not found.");
    }
    return conversation;
  }

  async getDetail(user: UserRecord, conversationId: string): Promise<ConversationDetail> {
    const conversation = await this.getOwned(user, conversationId);
    const messages = await this.messages.listByConversation(conversation.id);
    const firstUser = messages.find((message) => message.role === "user");
    return {
      ...toConversationSummary({
        ...conversation,
        messageCount: messages.length,
        preview: firstUser?.content ?? "",
      }),
      messages: messages.map(toMessageDto),
    };
  }

  async delete(user: UserRecord, conversationId: string): Promise<void> {
    await this.getOwned(user, conversationId);
    await this.conversations.delete(conversationId);
  }

  async rename(user: UserRecord, conversationId: string, title: string): Promise<ConversationSummary> {
    const conversation = await this.getOwned(user, conversationId);
    const updated = await this.conversations.update(conversation.id, { title });
    if (!updated) throw notFound("Conversation not found.");
    const detail = await this.getDetail(user, conversationId);
    return detail;
  }

  async assertConversationCourseAccess(
    user: UserRecord,
    conversation: ConversationRecord,
    courseId: string | null | undefined,
    hasCourseAccess: (courseId: string) => Promise<boolean>,
  ): Promise<void> {
    if (!courseId) return;
    const allowed = await hasCourseAccess(courseId);
    if (!allowed) {
      throw forbidden("You do not have access to the selected course.");
    }
  }
}
