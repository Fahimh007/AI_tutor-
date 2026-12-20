import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ChromaClient } from "chromadb";
import request from "supertest";
import { expect } from "vitest";
import type { Express } from "express";
import type { DocumentRecordDto } from "@ai-tutor/shared";
import { loadConfig, type AppConfig } from "../../src/config/env.js";
import { createApp } from "../../src/app.js";
import { createContainer, type AppContainer, type ContainerOverrides } from "../../src/container.js";
import { createPool, type DbPool } from "../../src/db/pool.js";
import { nullLogger } from "../../src/utils/logger.js";
import { parseChromaClientArgs } from "../../src/services/rag/chroma.service.js";
import type { EmbeddingsProvider } from "../../src/services/rag/embedding.service.js";
import type {
  ChatMessage,
  ChatModelAdapter,
  LlmInvokeResult,
  LlmStreamChunk,
} from "../../src/services/ai/llm.service.js";
import type { SearchProvider } from "../../src/services/search/providers.js";
import type { RawWebResult } from "../../src/services/search/types.js";
import { testDatabaseUrl } from "./test-db.js";

export const INTEGRATION_ENABLED = process.env.RUN_INTEGRATION_TESTS === "true";
/** `describe` when integration tests are enabled, otherwise a skipped suite. */
export const describeIntegration = INTEGRATION_ENABLED ? describe : describe.skip;

export const DETERMINISTIC_EMBEDDING_MODEL = "test-deterministic-embed";
const EMBEDDING_DIMENSION = 1024;

const STOPWORDS = new Set(
  (
    "a an the and or but if then than so of to in on at by for with from as into about over under " +
    "is are was were be been being am do does did done have has had having can could should would will " +
    "shall may might must it its this that these those they them their there here we our us you your i " +
    "me my he she him her his who whom whose which what when where why how not no yes also too very just " +
    "more most much many some any each other another such only own same than once please explain describe " +
    "tell give show find help understand really actually basically"
  ).split(/\s+/),
);

function fnv1a(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Lexical hashing embedder: texts that share content words get a high cosine similarity. */
export function embedTextDeterministically(text: string, dimension = EMBEDDING_DIMENSION): number[] {
  const vector = new Array<number>(dimension).fill(0);
  const tokens = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  for (const raw of tokens) {
    const token = raw.replace(/'s$/, "");
    if (token.length < 2 || STOPWORDS.has(token)) continue;
    vector[fnv1a(token) % dimension] += 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (norm === 0) {
    vector[fnv1a(text) % dimension] = 1;
    return vector;
  }
  return vector.map((value) => value / norm);
}

export class DeterministicEmbeddingsProvider implements EmbeddingsProvider {
  readonly provider = "local" as const;
  readonly model = DETERMINISTIC_EMBEDDING_MODEL;
  /** When > 0, the next N calls reject (simulates an embedding outage). */
  failNextCalls = 0;
  /** When true, every call rejects. */
  failAlways = false;
  documentCalls = 0;
  queryCalls = 0;
  lastError: Error = new Error("Deterministic test embedding provider is unavailable");

  private maybeFail(): void {
    if (this.failAlways) throw this.lastError;
    if (this.failNextCalls > 0) {
      this.failNextCalls -= 1;
      throw this.lastError;
    }
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    this.documentCalls += 1;
    this.maybeFail();
    return texts.map((text) => embedTextDeterministically(text));
  }

  async embedQuery(text: string): Promise<number[]> {
    this.queryCalls += 1;
    this.maybeFail();
    return embedTextDeterministically(text);
  }

  reset(): void {
    this.failNextCalls = 0;
    this.failAlways = false;
  }
}

/* ------------------------------ Scripted LLM ------------------------------ */

export interface AnalyzerDecision {
  standaloneQuery: string;
  needsRag: boolean;
  needsWeb: boolean;
  searchQuery: string;
  intent: "conceptual" | "definition" | "problem_solving" | "current_events" | "follow_up" | "other";
}

export interface AnalyzerCall {
  message: string;
  hasCourseDocuments: boolean;
  summaryIncluded: boolean;
  historyIncluded: boolean;
  raw: string;
}

export interface AnswerCall {
  messages: ChatMessage[];
  system: string;
  question: string;
  evidenceXml: string;
  index: number;
}

function abortError(): Error {
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

/** Mirrors the routing rules of a well-behaved analyzer model closely enough for tests. */
export function scriptedAnalyzer(input: AnalyzerCall): Partial<AnalyzerDecision> {
  const textual = /\b(latest|today|current|recent|news|2026|this year)\b/i.test(input.message);
  return {
    standaloneQuery: input.message,
    needsRag: input.hasCourseDocuments,
    needsWeb: textual,
    searchQuery: textual ? input.message : "",
    intent: textual ? "current_events" : "conceptual",
  };
}

/** Default answer: grounds a short explanation in the first evidence source when one exists. */
export function scriptedAnswer(call: AnswerCall): string {
  const first = /<source id="([SW]\d+)"/.exec(call.evidenceXml)?.[1];
  return first
    ? `Here is the key idea, explained from the available material [${first}]. Review the cited passage for the full details.`
    : "Here is a clear explanation from general knowledge, with no course or web sources needed.";
}

function splitIntoDeltas(text: string, size = 24): string[] {
  const deltas: string[] = [];
  let index = 0;
  while (index < text.length) {
    let end = Math.min(text.length, index + size);
    if (end < text.length) {
      const space = text.lastIndexOf(" ", end);
      if (space > index + 4) end = space + 1;
    }
    deltas.push(text.slice(index, end));
    index = end;
  }
  return deltas;
}

/** A scripted ChatModelAdapter: separate handlers for routing, summarization and streaming answers. */
export class ScriptedChatModel implements ChatModelAdapter {
  readonly provider = "scripted";
  readonly model = "scripted-tutor-v1";

  analyzer: (input: AnalyzerCall) => Partial<AnalyzerDecision> = scriptedAnalyzer;
  answer: (call: AnswerCall) => string | string[] = scriptedAnswer;
  summary = "The student is working through the course material.";
  analyzerRaw: ((input: AnalyzerCall) => string) | null = null;
  summaryError: Error | null = null;
  streamErrorBefore: Error | null = null;
  streamErrorAfterDeltas: Error | null = null;
  streamDelayMs = 0;

  readonly analyzerCalls: AnalyzerCall[] = [];
  readonly summaryCalls: string[] = [];
  readonly answerCalls: AnswerCall[] = [];
  readonly streamedMessageLists: ChatMessage[][] = [];

  private parseAnalyzerPrompt(userPrompt: string): AnalyzerCall {
    return {
      message: /Latest student message:\n([\s\S]*?)\n\nReturn the JSON routing object now\./.exec(userPrompt)?.[1] ?? "",
      hasCourseDocuments: /hasCourseDocuments:\s*(true|false)/.exec(userPrompt)?.[1] === "true",
      summaryIncluded: userPrompt.includes("Conversation summary:"),
      historyIncluded: userPrompt.includes("Recent conversation:\nStudent:") || userPrompt.includes("Recent conversation:\nTutor:"),
      raw: userPrompt,
    };
  }

  async invoke(messages: ChatMessage[]): Promise<LlmInvokeResult> {
    const system = messages[0]?.content ?? "";
    const user = messages[messages.length - 1]?.content ?? "";
    if (system.includes("routing component of an AI Tutor")) {
      const call = this.parseAnalyzerPrompt(user);
      this.analyzerCalls.push(call);
      if (this.analyzerRaw) return { content: this.analyzerRaw(call) };
      const decision = this.analyzer(call);
      return {
        content: JSON.stringify({
          standaloneQuery: decision.standaloneQuery ?? call.message,
          needsRag: decision.needsRag ?? call.hasCourseDocuments,
          needsWeb: decision.needsWeb ?? false,
          searchQuery: decision.searchQuery ?? "",
          intent: decision.intent ?? "conceptual",
        }),
      };
    }
    if (system.includes("rolling summary of a tutoring conversation")) {
      this.summaryCalls.push(user);
      if (this.summaryError) throw this.summaryError;
      return { content: this.summary };
    }
    throw new Error("ScriptedChatModel received an unexpected invoke request");
  }

  async *stream(messages: ChatMessage[], options?: { signal?: AbortSignal }): AsyncIterable<LlmStreamChunk> {
    this.streamedMessageLists.push(messages);
    const system = messages[0]?.content ?? "";
    const userMessage = [...messages].reverse().find((message) => message.role === "user");
    const raw = userMessage?.content ?? "";
    const call: AnswerCall = {
      messages,
      system,
      question: /Student question:\n([\s\S]*?)\n\n<evidence>/.exec(raw)?.[1] ?? "",
      evidenceXml: /<evidence>\n([\s\S]*?)\n<\/evidence>/.exec(raw)?.[1] ?? "",
      index: this.answerCalls.length,
    };
    this.answerCalls.push(call);
    if (this.streamErrorBefore) throw this.streamErrorBefore;
    const output = this.answer(call);
    const deltas = Array.isArray(output) ? output : splitIntoDeltas(output);
    for (const delta of deltas) {
      if (options?.signal?.aborted) throw abortError();
      if (this.streamDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.streamDelayMs));
      if (options?.signal?.aborted) throw abortError();
      yield { content: delta };
    }
    if (this.streamErrorAfterDeltas) throw this.streamErrorAfterDeltas;
  }

  reset(): void {
    this.analyzer = scriptedAnalyzer;
    this.answer = scriptedAnswer;
    this.summary = "The student is working through the course material.";
    this.analyzerRaw = null;
    this.summaryError = null;
    this.streamErrorBefore = null;
    this.streamErrorAfterDeltas = null;
    this.streamDelayMs = 0;
    this.analyzerCalls.length = 0;
    this.summaryCalls.length = 0;
    this.answerCalls.length = 0;
    this.streamedMessageLists.length = 0;
  }
}

/* --------------------------- Scripted web search --------------------------- */

export class ScriptedWebSearchProvider implements SearchProvider {
  readonly name = "scripted-search";
  readonly queries: string[] = [];
  responses: Array<RawWebResult[] | Error> = [];
  responder: ((query: string) => RawWebResult[] | Error) | null = null;
  persistentError: Error | null = null;
  delayMs = 0;

  async search(query: string, options: { maxResults: number; signal: AbortSignal }): Promise<RawWebResult[]> {
    this.queries.push(query);
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (options.signal.aborted) throw abortError();
    if (this.responder) {
      const result = this.responder(query);
      if (result instanceof Error) throw result;
      return result;
    }
    if (this.persistentError) throw this.persistentError;
    const next = this.responses.shift();
    if (next instanceof Error) throw next;
    return next ?? [];
  }

  reset(): void {
    this.queries.length = 0;
    this.responses = [];
    this.responder = null;
    this.persistentError = null;
    this.delayMs = 0;
  }
}

/* --------------------------------- Harness -------------------------------- */

function baseEnvironment(): Record<string, string> {
  const rootDatabaseUrl = process.env.DATABASE_URL;
  if (!rootDatabaseUrl) {
    throw new Error("DATABASE_URL must be configured (root .env or environment) to run integration tests.");
  }
  return {
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    JWT_SECRET: "integration-test-only-secret-0123456789-abcdefghijklmnopqrstuvwxyz",
    DATABASE_URL: testDatabaseUrl(rootDatabaseUrl),
    DATABASE_POOL_MAX: "8",
    CHROMA_URL: process.env.CHROMA_URL || "http://localhost:8000",
    EMBEDDING_PROVIDER: "local",
    EMBEDDING_MODEL: DETERMINISTIC_EMBEDDING_MODEL,
    EMBEDDING_QUERY_PREFIX: "",
    EMBEDDING_DOCUMENT_PREFIX: "",
    EMBEDDING_CACHE_TTL_SECONDS: "0",
    EMBEDDING_TIMEOUT_MS: "5000",
    EMBEDDING_BATCH_SIZE: "16",
    LLM_PROVIDER: "openai",
    LLM_MODEL: "",
    LLM_API_KEY: "",
    LLM_BASE_URL: "",
    SEARCH_PROVIDER: "none",
    SEARCH_API_KEY: "",
    SEARCH_FETCH_PAGES: "false",
    RERANK_PROVIDER: "none",
    RATE_LIMIT_ENABLED: "false",
    ALLOW_REGISTRATION: "true",
    ALLOW_STUDENT_COURSE_UPLOADS: "false",
    RETAIN_SOURCE_FILES: "true",
    RETRIEVAL_SCORE_THRESHOLD: "0.09",
    RETRIEVAL_TOP_K: "12",
    RERANK_TOP_K: "5",
    RETRIEVAL_CACHE_TTL_SECONDS: "0",
    RAG_MAX_CONTEXT_TOKENS: "4000",
    WEB_MAX_CONTEXT_TOKENS: "2000",
    CHUNK_SIZE_TOKENS: "220",
    CHUNK_OVERLAP_TOKENS: "30",
    MAX_CHUNKS_PER_DOCUMENT: "500",
    CONVERSATION_WINDOW_MESSAGES: "6",
    CONVERSATION_SUMMARY_TRIGGER: "4",
    INGESTION_INLINE_WORKER: "true",
    INGESTION_POLL_MS: "60000",
    INGESTION_MAX_ATTEMPTS: "1",
    SEARCH_MAX_RESULTS: "5",
    SEARCH_TIMEOUT_MS: "2000",
    SEARCH_CACHE_TTL_SECONDS: "0",
  };
}

const TRUNCATE_SQL =
  "TRUNCATE messages, conversations, ingestion_jobs, documents, course_enrollments, courses, knowledge_base_meta, users RESTART IDENTITY CASCADE";

export type AuthAgent = ReturnType<typeof request.agent>;

export interface HarnessOptions {
  env?: Record<string, string>;
  llm?: boolean;
  search?: boolean;
}

export interface VariantOptions {
  env?: Record<string, string>;
  llm?: boolean;
  search?: boolean;
  /** "shared" reuses the primary fake provider, "none" simulates unconfigured embeddings. */
  embeddings?: "shared" | "none";
}

export interface HarnessVariant {
  app: Express;
  container: AppContainer;
  config: AppConfig;
  llm: ScriptedChatModel | null;
  search: ScriptedWebSearchProvider | null;
  embeddings: DeterministicEmbeddingsProvider | null;
  close(): Promise<void>;
}

async function deleteChromaCollection(config: AppConfig): Promise<void> {
  try {
    const client = new ChromaClient(parseChromaClientArgs(config.CHROMA_URL));
    await client.deleteCollection({ name: config.CHROMA_COLLECTION });
  } catch {
    // Collection may never have been created or Chroma may be down; nothing to clean up.
  }
}

function buildVariant(
  config: AppConfig,
  pool: DbPool,
  providers: {
    llm: ScriptedChatModel | null;
    search: ScriptedWebSearchProvider | null;
    embeddings: DeterministicEmbeddingsProvider | null;
  },
): HarnessVariant {
  const overrides: ContainerOverrides = {
    ...(providers.llm ? { llm: providers.llm } : {}),
    embeddings: providers.embeddings,
    searchProvider: providers.search,
  };
  const container = createContainer({ config, logger: nullLogger, pool, overrides });
  const app = createApp(container);
  return {
    app,
    container,
    config,
    llm: providers.llm,
    search: providers.search,
    embeddings: providers.embeddings,
    async close() {
      await container.shutdown().catch(() => undefined);
    },
  };
}

export class TestHarness {
  readonly app: Express;
  readonly container: AppContainer;
  readonly config: AppConfig;
  readonly pool: DbPool;
  readonly llm: ScriptedChatModel;
  readonly search: ScriptedWebSearchProvider;
  readonly embeddings: DeterministicEmbeddingsProvider;
  readonly uploadDir: string;
  readonly collectionName: string;
  private readonly source: Record<string, string>;
  private closed = false;

  constructor(init: {
    app: Express;
    container: AppContainer;
    config: AppConfig;
    pool: DbPool;
    llm: ScriptedChatModel;
    search: ScriptedWebSearchProvider;
    embeddings: DeterministicEmbeddingsProvider;
    uploadDir: string;
    source: Record<string, string>;
  }) {
    this.app = init.app;
    this.container = init.container;
    this.config = init.config;
    this.pool = init.pool;
    this.llm = init.llm;
    this.search = init.search;
    this.embeddings = init.embeddings;
    this.uploadDir = init.uploadDir;
    this.collectionName = init.config.CHROMA_COLLECTION;
    this.source = init.source;
  }

  /** Clears all application tables and in-memory caches between tests. */
  async resetDatabase(): Promise<void> {
    await this.pool.query(TRUNCATE_SQL);
    this.container.retrievalService.clearCache();
    this.container.webSearchService.clearCache();
    this.llm.reset();
    this.search.reset();
    this.embeddings.reset();
  }

  /** Builds an app that shares the database, Chroma collection and uploaded files but changes wiring. */
  variant(options: VariantOptions = {}): HarnessVariant {
    const config = loadConfig({ ...this.source, ...(options.env ?? {}) } as NodeJS.ProcessEnv);
    const useLlm = options.llm ?? true;
    const useSearch = options.search ?? true;
    const llm = useLlm ? this.llm : null;
    const search = useSearch ? this.search : null;
    const embeddings = (options.embeddings ?? "shared") === "none" ? null : this.embeddings;
    return buildVariant(config, this.pool, { llm, search, embeddings });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.container.shutdown().catch(() => undefined);
    await this.pool.end().catch(() => undefined);
    await deleteChromaCollection(this.config);
    await fs.rm(this.uploadDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Creates an isolated harness with a fresh Chroma collection, upload directory and clean database. */
export async function createHarness(options: HarnessOptions = {}): Promise<TestHarness> {
  const uploadDir = path.join(os.tmpdir(), `ai-tutor-it-${process.pid}-${randomUUID().slice(0, 8)}`);
  await fs.mkdir(uploadDir, { recursive: true });
  const collectionName = `ai_tutor_it_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const source: Record<string, string> = {
    ...baseEnvironment(),
    UPLOAD_DIR: uploadDir,
    CHROMA_COLLECTION: collectionName,
    ...(options.env ?? {}),
  };
  const config = loadConfig(source as NodeJS.ProcessEnv);
  const pool = createPool(config, nullLogger);
  await pool.query(TRUNCATE_SQL);
  const llm = options.llm === false ? null : new ScriptedChatModel();
  const search = options.search === false ? null : new ScriptedWebSearchProvider();
  const embeddings = new DeterministicEmbeddingsProvider();
  const variant = buildVariant(config, pool, { llm, search, embeddings });
  return new TestHarness({
    app: variant.app,
    container: variant.container,
    config,
    pool,
    llm: llm as ScriptedChatModel,
    search: search as ScriptedWebSearchProvider,
    embeddings,
    uploadDir,
    source,
  });
}

/* ------------------------------ Test utilities ----------------------------- */

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  displayName: string;
  role: "student" | "teacher" | "admin";
  agent: AuthAgent;
}

export interface RegisterOptions {
  role?: "student" | "teacher" | "admin";
  email?: string;
  password?: string;
  displayName?: string;
  educationLevel?: "middle_school" | "high_school" | "undergraduate" | "graduate" | "self_learner";
  pool?: DbPool;
}

/** Registers a fresh user through the public API and returns an authenticated supertest agent. */
export async function registerUser(app: Express, options: RegisterOptions = {}): Promise<TestUser> {
  const email = options.email ?? `user-${randomUUID().slice(0, 8)}@test.local`;
  const password = options.password ?? "Passw0rd!Secret";
  const displayName = options.displayName ?? "Test Learner";
  const role = options.role ?? "student";
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/register").send({
    email,
    password,
    displayName,
    role: role === "admin" ? "student" : role,
    ...(options.educationLevel ? { educationLevel: options.educationLevel } : {}),
  });
  expect(res.status, `register failed: ${JSON.stringify(res.body)}`).toBe(201);
  const user = res.body.user as { id: string; role: "student" | "teacher" | "admin" };
  if (role === "admin") {
    if (!options.pool) throw new Error("pool is required to promote a test user to admin");
    await options.pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);
    // resolveToken re-reads the user from the database on every request, so the cookie stays valid.
    user.role = "admin";
  }
  return { id: user.id, email, password, displayName, role: user.role, agent };
}

/** Signs in an existing user and returns an agent carrying that user's session cookie. */
export async function loginUser(app: Express, email: string, password: string): Promise<AuthAgent> {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/login").send({ email, password });
  expect(res.status, `login failed: ${JSON.stringify(res.body)}`).toBe(200);
  return agent;
}

export async function createCourse(
  app: Express,
  owner: TestUser,
  body: { title?: string; subject?: string; description?: string; gradeLevel?: string } = {},
): Promise<{ id: string; title: string; subject: string; ownerId: string; role: string | null; memberCount: number }> {
  const res = await owner.agent.post("/api/courses").send({
    title: body.title ?? "Physics 101",
    subject: body.subject ?? "Physics",
    description: body.description ?? "Foundations of classical mechanics.",
  });
  expect(res.status, `course creation failed: ${JSON.stringify(res.body)}`).toBe(201);
  return res.body.course;
}

export async function enrollStudent(app: Express, manager: TestUser, courseId: string, email: string): Promise<void> {
  const res = await manager.agent.post(`/api/courses/${courseId}/members`).send({ email });
  expect(res.status, `enrollment failed: ${JSON.stringify(res.body)}`).toBe(201);
}

export interface UploadOptions {
  filename: string;
  content: string | Buffer;
  contentType?: string;
  fields?: Record<string, string>;
}

/** Uploads a document through the API and returns the queued document DTO. */
export async function uploadDocument(app: Express, user: TestUser, options: UploadOptions): Promise<DocumentRecordDto> {
  const req = user.agent.post("/api/documents/upload");
  for (const [key, value] of Object.entries(options.fields ?? {})) req.field(key, value);
  req.attach(
    "file",
    Buffer.isBuffer(options.content) ? options.content : Buffer.from(options.content, "utf8"),
    { filename: options.filename, contentType: options.contentType ?? "application/octet-stream" },
  );
  const res = await req;
  expect(res.status, `upload failed: ${JSON.stringify(res.body)}`).toBe(202);
  return res.body.document as DocumentRecordDto;
}

/** Polls GET /api/documents/:id until the document reaches one of the target statuses. */
export async function waitForDocument(
  app: Express,
  user: TestUser,
  documentId: string,
  options: { until?: Array<"queued" | "processing" | "ready" | "failed">; timeoutMs?: number } = {},
): Promise<DocumentRecordDto> {
  const targets = options.until ?? ["ready", "failed"];
  const deadline = Date.now() + (options.timeoutMs ?? 20_000);
  let last: DocumentRecordDto | null = null;
  while (Date.now() < deadline) {
    const res = await user.agent.get(`/api/documents/${documentId}`);
    if (res.status === 200) {
      last = res.body.document as DocumentRecordDto;
      if (targets.includes(last.status)) return last;
    }
    await sleep(75);
  }
  throw new Error(
    `Document ${documentId} did not reach ${targets.join("/")} in time (last status: ${last?.status ?? "unknown"}, error: ${last?.errorMessage ?? "none"})`,
  );
}

/** Uploads a document and waits until ingestion finishes (ready by default). */
export async function ingestDocument(
  app: Express,
  user: TestUser,
  options: UploadOptions,
  expected: "ready" | "failed" = "ready",
): Promise<DocumentRecordDto> {
  const uploaded = await uploadDocument(app, user, options);
  const finished = await waitForDocument(app, user, uploaded.id, { until: [expected] });
  return finished;
}

/* ---------------------------------- SSE ---------------------------------- */

export interface ParsedSseEvent {
  event: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

/** Parses a complete text/event-stream body into ordered events. Comments are ignored. */
export function parseSse(text: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  const normalized = text.replace(/\r\n/g, "\n");
  for (const block of normalized.split("\n\n")) {
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) continue;
    events.push({ event, data: JSON.parse(dataLines.join("\n")) });
  }
  return events;
}

/** Sends a streaming chat request and returns the raw response plus parsed SSE events. */
export async function streamChat(
  app: Express,
  user: TestUser,
  body: Record<string, unknown>,
): Promise<{ status: number; headers: Record<string, string>; text: string; events: ParsedSseEvent[] }> {
  const res = await user.agent.post("/api/chat/stream").send(body);
  const text = typeof res.text === "string" ? res.text : "";
  return {
    status: res.status,
    headers: res.headers as Record<string, string>,
    text,
    events: res.status === 200 ? parseSse(text) : [],
  };
}
