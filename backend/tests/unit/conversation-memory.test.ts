import { describe, expect, it, vi } from "vitest";
import { ConversationMemoryService } from "../../src/services/conversation/conversation-memory.service.js";
import { LlmService } from "../../src/services/ai/llm.service.js";
import { PromptService } from "../../src/services/ai/prompt.service.js";
import type { ConversationRepository } from "../../src/repositories/postgres/conversation.repository.js";
import type { MessageRepository } from "../../src/repositories/postgres/message.repository.js";
import type { ConversationRecord, MessageRecord } from "../../src/repositories/types.js";
import { FakeChatModel, testConfig, silentLogger } from "./helpers.js";

function conversation(overrides: Partial<ConversationRecord> = {}): ConversationRecord {
  return {
    id: "conv-1",
    userId: "user-1",
    courseId: null,
    title: "Physics help",
    retrievalMode: "hybrid",
    summary: null,
    summaryUpto: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastMessageAt: null,
    ...overrides,
  };
}

let messageCounter = 0;
function message(role: "user" | "assistant", content: string, overrides: Partial<MessageRecord> = {}): MessageRecord {
  messageCounter += 1;
  return {
    id: `msg-${messageCounter}`,
    conversationId: "conv-1",
    role,
    content,
    status: role === "user" ? "complete" : "complete",
    clientMessageId: null,
    retrievalMode: null,
    courseId: null,
    sources: [],
    metadata: {},
    createdAt: new Date(2026, 0, 1, 0, 0, messageCounter).toISOString(),
    ...overrides,
  };
}

function turnPair(index: number): MessageRecord[] {
  return [
    message("user", `Question ${index} about Newton's laws?`),
    message("assistant", `Answer ${index}: force equals mass times acceleration.`),
  ];
}

function setup(options: { conversation?: ConversationRecord | null; messages?: MessageRecord[]; llmOutput?: string; llmFails?: boolean; messagesThrow?: boolean } = {}) {
  const record = options.conversation === undefined ? conversation() : options.conversation;
  const listByConversation = vi.fn(async () => {
    if (options.messagesThrow) throw new Error("database unavailable");
    return options.messages ?? [];
  });
  const findById = vi.fn(async () => record);
  const updateSummary = vi.fn(async () => undefined);
  const conversations = { findById, updateSummary } as unknown as ConversationRepository;
  const messages = { listByConversation } as unknown as MessageRepository;

  const adapter = new FakeChatModel({
    invoke: () => {
      if (options.llmFails) throw new Error("summary model down");
      return { content: options.llmOutput ?? "  Student is   studying\nNewton's laws. " };
    },
  });
  const config = testConfig({ CONVERSATION_WINDOW_MESSAGES: "6", CONVERSATION_SUMMARY_TRIGGER: "4" });
  const llm = new LlmService(config, undefined, adapter);
  const service = new ConversationMemoryService(
    config,
    conversations,
    messages,
    llm,
    new PromptService(),
    silentLogger,
  );
  return { service, findById, listByConversation, updateSummary, adapter };
}

describe("ConversationMemoryService.buildContext", () => {
  it("returns only the most recent window of messages plus the stored summary", () => {
    const { service } = setup();
    const prior = Array.from({ length: 10 }, (_, index) => message(index % 2 === 0 ? "user" : "assistant", `Message ${index}`));
    const context = service.buildContext(conversation({ summary: "Earlier summary", summaryUpto: 4 }), prior);
    expect(context.history).toEqual([
      { role: "user", content: "Message 4" },
      { role: "assistant", content: "Message 5" },
      { role: "user", content: "Message 6" },
      { role: "assistant", content: "Message 7" },
      { role: "user", content: "Message 8" },
      { role: "assistant", content: "Message 9" },
    ]);
    expect(context.summary).toBe("Earlier summary");
    expect(context.summaryUpto).toBe(4);
  });

  it("drops blank failed/cancelled assistant placeholders but keeps partial streamed text", () => {
    const { service } = setup();
    const prior = [
      message("user", "Hi"),
      message("assistant", "   ", { status: "error" }),
      message("assistant", "", { status: "cancelled" }),
      message("assistant", "Partial answer before the connection dropped", { status: "error" }),
      message("user", "Try again"),
    ];
    const context = service.buildContext(conversation(), prior);
    expect(context.history.map((item) => item.content)).toEqual([
      "Hi",
      "Partial answer before the connection dropped",
      "Try again",
    ]);
    expect(service.buildContext(conversation(), []).history).toEqual([]);
  });
});

describe("ConversationMemoryService.refreshSummaryIfNeeded", () => {
  it("returns false when the conversation does not exist", async () => {
    const { service, listByConversation } = setup({ conversation: null });
    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);
    expect(listByConversation).not.toHaveBeenCalled();
  });

  it("does nothing while the conversation fits inside the verbatim window", async () => {
    const { service, updateSummary, adapter } = setup({ messages: [turnPair(1), turnPair(2)].flat() });
    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);
    expect(adapter.invocations).toHaveLength(0);
    expect(updateSummary).not.toHaveBeenCalled();
  });

  it("waits until at least SUMMARY_TRIGGER older messages are uncovered", async () => {
    // 8 messages, window 6 -> older = 2 (< trigger 4)
    const eight = [turnPair(1), turnPair(2), turnPair(3), turnPair(4)].flat();
    const wait = setup({ messages: eight });
    await expect(wait.service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);
    expect(wait.updateSummary).not.toHaveBeenCalled();

    // 10 messages, window 6 -> older = 4 (== trigger)
    const ten = [turnPair(1), turnPair(2), turnPair(3), turnPair(4), turnPair(5)].flat();
    const run = setup({ messages: ten });
    await expect(run.service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(true);
    expect(run.updateSummary).toHaveBeenCalledTimes(1);
  });

  it("summarizes only the messages that fell out of the window and stores a normalized summary", async () => {
    const messages = [turnPair(1), turnPair(2), turnPair(3), turnPair(4), turnPair(5)].flat(); // 10 messages
    const { service, updateSummary, adapter } = setup({
      conversation: conversation({ summary: null, summaryUpto: 0 }),
      messages,
      llmOutput: "  Student is   studying\nNewton's laws. ",
    });

    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(true);
    expect(updateSummary).toHaveBeenCalledWith("conv-1", "Student is studying Newton's laws.", 4);
    expect(adapter.invocations).toHaveLength(1);
    const [systemMessage, userMessage] = adapter.invocations[0];
    expect(systemMessage.role).toBe("system");
    expect(systemMessage.content.length).toBeGreaterThan(50);
    expect(userMessage.content).toContain("Existing summary: (none)");
    expect(userMessage.content).toContain("New messages to fold into the updated summary:");
    // Only the 4 older messages (indices 0..3) are folded in.
    expect(userMessage.content).toContain("Student: Question 1 about Newton's laws?");
    expect(userMessage.content).toContain("Tutor: Answer 2: force equals mass times acceleration.");
    expect(userMessage.content).not.toContain("Question 3");
  });

  it("increments from an existing summary and includes it in the prompt", async () => {
    const messages = [turnPair(1), turnPair(2), turnPair(3), turnPair(4), turnPair(5), turnPair(6), turnPair(7)].flat(); // 14 messages -> older 8
    const { service, updateSummary, adapter } = setup({
      conversation: conversation({ summary: "Earlier: kinematics basics.", summaryUpto: 4 }),
      messages,
    });
    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(true);
    expect(updateSummary).toHaveBeenCalledWith("conv-1", "Student is studying Newton's laws.", 8);
    const prompt = adapter.invocations[0][1].content;
    expect(prompt).toContain("Existing summary:\nEarlier: kinematics basics.");
    // Starts folding at the first uncovered message (index 4 = Question 3) and stops before the window (index 8 = Question 5).
    expect(prompt).toContain("Question 3");
    expect(prompt).toContain("Answer 4");
    expect(prompt).not.toContain("Question 5");
  });

  it("bounds the transcript to the latest 24 uncovered older messages", async () => {
    const pairs = Array.from({ length: 20 }, (_, index) => turnPair(index + 1)).flat(); // 40 messages -> older 34
    const { service, updateSummary, adapter } = setup({ messages: pairs });
    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(true);
    expect(updateSummary).toHaveBeenCalledWith("conv-1", "Student is studying Newton's laws.", 34);
    const prompt = adapter.invocations[0][1].content;
    // Covers older indices 10..33 (24 messages), i.e. Question 6 .. Answer 17.
    expect(prompt).toContain("Question 6 ");
    expect(prompt).toContain("Answer 17");
    expect(prompt).not.toContain("Question 5 ");
    expect(prompt).not.toContain("Question 18");
  });

  it("ignores blank, failed and incomplete messages when counting", async () => {
    const noisy = [
      ...turnPair(1),
      ...turnPair(2),
      ...turnPair(3),
      ...turnPair(4),
      message("assistant", "", { status: "error" }),
      message("assistant", "   ", { status: "cancelled" }),
      message("user", "   "),
      message("assistant", "partial text", { status: "error" }),
      message("user", "latest question"),
    ];
    // 9 usable messages -> older 3 (< trigger 4) -> no refresh
    const { service, updateSummary } = setup({ messages: noisy });
    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);
    expect(updateSummary).not.toHaveBeenCalled();
  });

  it("does not call the LLM when it is not configured", async () => {
    const messages = [turnPair(1), turnPair(2), turnPair(3), turnPair(4), turnPair(5)].flat();
    const updateSummary = vi.fn(async () => undefined);
    const conversations = { findById: vi.fn(async () => conversation()), updateSummary } as unknown as ConversationRepository;
    const repository = { listByConversation: vi.fn(async () => messages) } as unknown as MessageRepository;
    const config = testConfig({ CONVERSATION_WINDOW_MESSAGES: "6", CONVERSATION_SUMMARY_TRIGGER: "4" });
    const service = new ConversationMemoryService(
      config,
      conversations,
      repository,
      new LlmService(config),
      new PromptService(),
      silentLogger,
    );
    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);
    expect(updateSummary).not.toHaveBeenCalled();
  });

  it("truncates overly long summaries to 4000 characters", async () => {
    const messages = [turnPair(1), turnPair(2), turnPair(3), turnPair(4), turnPair(5)].flat();
    const { service, updateSummary } = setup({ messages, llmOutput: "word ".repeat(2_000) });
    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(true);
    const stored = updateSummary.mock.calls[0] as unknown as [string, string, number];
    expect(stored[1].length).toBeLessThanOrEqual(4000);
    expect(stored[1].length).toBeGreaterThan(3900);
  });

  it("returns false and stores nothing when the model returns an empty summary", async () => {
    const messages = [turnPair(1), turnPair(2), turnPair(3), turnPair(4), turnPair(5)].flat();
    const { service, updateSummary } = setup({ messages, llmOutput: "   \n  " });
    await expect(service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);
    expect(updateSummary).not.toHaveBeenCalled();
  });

  it("never throws: keeps the previous summary when the model or repository fails", async () => {
    const messages = [turnPair(1), turnPair(2), turnPair(3), turnPair(4), turnPair(5)].flat();
    const failingModel = setup({ messages, llmFails: true });
    await expect(failingModel.service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);
    expect(failingModel.updateSummary).not.toHaveBeenCalled();

    const failingRepo = setup({ messages, messagesThrow: true });
    await expect(failingRepo.service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);

    const failingUpdate = setup({ messages });
    failingUpdate.updateSummary.mockRejectedValueOnce(new Error("write failed"));
    await expect(failingUpdate.service.refreshSummaryIfNeeded("conv-1")).resolves.toBe(false);
  });
});
