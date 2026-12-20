import { z } from "zod";

/** Retrieval modes supported by the AI Tutor workflow. */
export const retrievalModeSchema = z.enum(["rag", "web", "hybrid"]);
export type RetrievalMode = z.infer<typeof retrievalModeSchema>;

export const userRoleSchema = z.enum(["student", "teacher", "admin"]);
export type UserRole = z.infer<typeof userRoleSchema>;

export const tokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
});
export type TokenUsage = z.infer<typeof tokenUsageSchema>;

export const retrievalLatencySchema = z.record(z.string(), z.number());
export type RetrievalLatency = z.infer<typeof retrievalLatencySchema>;
