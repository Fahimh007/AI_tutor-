import { z } from "zod";
import { retrievalModeSchema, tokenUsageSchema } from "./retrieval.js";

/* ------------------------------- Sources -------------------------------- */

export const ragSourceSchema = z.object({
  id: z.string().regex(/^S\d+$/),
  type: z.literal("document"),
  title: z.string(),
  documentId: z.string(),
  pageNumber: z.number().int().positive().nullable(),
  sectionTitle: z.string().nullable(),
  courseId: z.string().nullable(),
  subject: z.string().nullable(),
  snippet: z.string(),
  cited: z.boolean(),
});
export type RagSource = z.infer<typeof ragSourceSchema>;

export const webSourceSchema = z.object({
  id: z.string().regex(/^W\d+$/),
  type: z.literal("web"),
  title: z.string(),
  url: z.string(),
  domain: z.string(),
  publishedDate: z.string().nullable(),
  snippet: z.string(),
  cited: z.boolean(),
});
export type WebSource = z.infer<typeof webSourceSchema>;

export const sourceSchema = z.discriminatedUnion("type", [ragSourceSchema, webSourceSchema]);
export type Source = z.infer<typeof sourceSchema>;

/* ------------------------------- Messages ------------------------------- */

export const messageRoleSchema = z.enum(["user", "assistant"]);
export const messageStatusSchema = z.enum(["complete", "error", "cancelled"]);
export type MessageStatus = z.infer<typeof messageStatusSchema>;

export const retrievalMetaSchema = z.object({
  plannedRag: z.boolean(),
  plannedWeb: z.boolean(),
  usedRag: z.boolean(),
  usedWeb: z.boolean(),
  ragOk: z.boolean().nullable(),
  webOk: z.boolean().nullable(),
  passages: z.number().int().nonnegative(),
  webResults: z.number().int().nonnegative(),
  insufficient: z.boolean(),
  reranked: z.boolean(),
  warnings: z.array(z.string()),
});
export type RetrievalMeta = z.infer<typeof retrievalMetaSchema>;

export const messageMetadataSchema = z
  .object({
    usage: tokenUsageSchema.optional(),
    latencyMs: z.record(z.string(), z.number()).optional(),
    retrieval: retrievalMetaSchema.optional(),
    decision: z.record(z.string(), z.unknown()).optional(),
    model: z.string().optional(),
  })
  .catchall(z.unknown());
export type MessageMetadata = z.infer<typeof messageMetadataSchema>;

export const messageSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  role: messageRoleSchema,
  content: z.string(),
  status: messageStatusSchema,
  clientMessageId: z.string().nullable(),
  retrievalMode: retrievalModeSchema.nullable(),
  courseId: z.string().nullable(),
  sources: z.array(sourceSchema),
  metadata: messageMetadataSchema,
  createdAt: z.string(),
});
export type Message = z.infer<typeof messageSchema>;

/* ----------------------------- Conversations ---------------------------- */

export const conversationSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  courseId: z.string().nullable(),
  retrievalMode: retrievalModeSchema,
  messageCount: z.number().int().nonnegative(),
  preview: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastMessageAt: z.string().nullable(),
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const conversationDetailSchema = conversationSummarySchema.extend({
  messages: z.array(messageSchema),
});
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;

export const conversationListResponseSchema = z.object({
  items: z.array(conversationSummarySchema),
});
export type ConversationListResponse = z.infer<typeof conversationListResponseSchema>;

export const updateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120),
});
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;

/* --------------------------------- Chat --------------------------------- */

export const chatRequestSchema = z
  .object({
    conversationId: z.string().uuid().optional(),
    message: z.string().trim().min(1).max(8000).optional(),
    clientMessageId: z.string().trim().min(8).max(100).optional(),
    courseId: z.string().uuid().nullable().optional(),
    retrievalMode: retrievalModeSchema.optional(),
    regenerate: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.regenerate && !value.message) {
      ctx.addIssue({ code: "custom", path: ["message"], message: "Message is required" });
    }
    if (value.regenerate && !value.conversationId) {
      ctx.addIssue({
        code: "custom",
        path: ["conversationId"],
        message: "conversationId is required to regenerate an answer",
      });
    }
  });
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export const chatResponseSchema = z.object({
  conversationId: z.string(),
  userMessageId: z.string(),
  assistantMessageId: z.string(),
  message: messageSchema,
  sources: z.array(sourceSchema),
});
export type ChatResponse = z.infer<typeof chatResponseSchema>;

export const conversationCreatedEventSchema = z.object({
  conversationId: z.string(),
  userMessageId: z.string(),
  assistantMessageId: z.string(),
  title: z.string(),
  isNew: z.boolean(),
});
export type ConversationCreatedEvent = z.infer<typeof conversationCreatedEventSchema>;
