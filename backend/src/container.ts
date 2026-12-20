import type { AppConfig } from "./config/env.js";
import { getConfig } from "./config/env.js";
import { createPool, type DbPool } from "./db/pool.js";
import { createLogger, type Logger } from "./utils/logger.js";
import { UserRepository } from "./repositories/postgres/user.repository.js";
import { CourseRepository } from "./repositories/postgres/course.repository.js";
import { DocumentRepository } from "./repositories/postgres/document.repository.js";
import { IngestionJobRepository } from "./repositories/postgres/ingestion-job.repository.js";
import { ConversationRepository } from "./repositories/postgres/conversation.repository.js";
import { MessageRepository } from "./repositories/postgres/message.repository.js";
import { KnowledgeBaseMetaRepository } from "./repositories/postgres/knowledge-base-meta.repository.js";
import { AuthService } from "./services/auth/auth.service.js";
import { CourseService } from "./services/course/course.service.js";
import { LlmService, type ChatModelAdapter } from "./services/ai/llm.service.js";
import { PromptService } from "./services/ai/prompt.service.js";
import { QueryAnalyzerService } from "./services/ai/query-analyzer.service.js";
import { AnswerGeneratorService } from "./services/ai/answer-generator.service.js";
import { ContextBuilderService } from "./services/ai/context-builder.service.js";
import { TutorService } from "./services/ai/tutor.service.js";
import { ChromaService } from "./services/rag/chroma.service.js";
import { DocumentParserService } from "./services/rag/document-parser.service.js";
import { ChunkingService } from "./services/rag/chunking.service.js";
import { EmbeddingService, type EmbeddingsProvider } from "./services/rag/embedding.service.js";
import {
  createReranker,
  type RerankerServiceLike,
} from "./services/rag/reranker.service.js";
import { RetrievalService } from "./services/rag/retrieval.service.js";
import { DocumentIngestionService } from "./services/rag/document-ingestion.service.js";
import { IngestionWorker } from "./services/rag/ingestion-worker.service.js";
import { DocumentService } from "./services/document/document.service.js";
import { ConversationService } from "./services/conversation/conversation.service.js";
import { ConversationMemoryService } from "./services/conversation/conversation-memory.service.js";
import { SearchResultProcessorService } from "./services/search/search-result-processor.service.js";
import { SafeFetchService } from "./services/search/safe-fetch.service.js";
import { SearchQueryService } from "./services/search/search-query.service.js";
import { WebSearchService } from "./services/search/web-search.service.js";
import { createSearchProvider, type SearchProvider } from "./services/search/providers.js";

export interface ContainerOverrides {
  llm?: ChatModelAdapter;
  /** Pass null to simulate a server without configured embeddings. */
  embeddings?: EmbeddingsProvider | null;
  /** Pass null to simulate a server without web search. */
  searchProvider?: SearchProvider | null;
  safeFetch?: SafeFetchService | null;
  reranker?: RerankerServiceLike;
  chroma?: ChromaService;
}

export interface AppContainer {
  config: AppConfig;
  logger: Logger;
  pool: DbPool;
  repos: {
    users: UserRepository;
    courses: CourseRepository;
    documents: DocumentRepository;
    jobs: IngestionJobRepository;
    conversations: ConversationRepository;
    messages: MessageRepository;
    kbMeta: KnowledgeBaseMetaRepository;
  };
  authService: AuthService;
  courseService: CourseService;
  documentService: DocumentService;
  documentParser: DocumentParserService;
  chunkingService: ChunkingService;
  embeddingService: EmbeddingService;
  chromaService: ChromaService;
  retrievalService: RetrievalService;
  reranker: RerankerServiceLike;
  webSearchService: WebSearchService;
  searchProcessor: SearchResultProcessorService;
  ingestionService: DocumentIngestionService;
  ingestionWorker: IngestionWorker;
  conversationService: ConversationService;
  conversationMemory: ConversationMemoryService;
  llmService: LlmService;
  promptService: PromptService;
  analyzerService: QueryAnalyzerService;
  answerGenerator: AnswerGeneratorService;
  contextBuilder: ContextBuilderService;
  tutorService: TutorService;
  shutdown: () => Promise<void>;
}

export interface CreateContainerOptions {
  config?: AppConfig;
  logger?: Logger;
  pool?: DbPool;
  overrides?: ContainerOverrides;
}

/** Composition root: wires repositories, integrations and domain services. */
export function createContainer(options: CreateContainerOptions = {}): AppContainer {
  const config = options.config ?? getConfig();
  const logger = options.logger ?? createLogger(config);
  const pool = options.pool ?? createPool(config, logger);
  const overrides = options.overrides ?? {};
  const hasOverride = <K extends keyof ContainerOverrides>(key: K): boolean =>
    Object.prototype.hasOwnProperty.call(overrides, key);

  const repos = {
    users: new UserRepository(pool),
    courses: new CourseRepository(pool),
    documents: new DocumentRepository(pool),
    jobs: new IngestionJobRepository(pool),
    conversations: new ConversationRepository(pool),
    messages: new MessageRepository(pool),
    kbMeta: new KnowledgeBaseMetaRepository(pool),
  };

  const authService = new AuthService(repos.users, config);
  const courseService = new CourseService(repos.courses);

  const llmService = new LlmService(config, logger, overrides.llm);
  const promptService = new PromptService();
  const analyzerService = new QueryAnalyzerService(config, llmService, promptService, logger);
  const answerGenerator = new AnswerGeneratorService(config, llmService, logger);
  const contextBuilder = new ContextBuilderService();

  const embeddingService = new EmbeddingService(
    config,
    logger,
    hasOverride("embeddings") ? overrides.embeddings : undefined,
  );
  const chromaService = overrides.chroma ?? new ChromaService(config, logger);
  const reranker = overrides.reranker ?? createReranker(config, llmService, logger);
  const retrievalService = new RetrievalService(
    config,
    embeddingService,
    chromaService,
    reranker,
    repos.documents,
    repos.kbMeta,
    logger,
  );

  const documentParser = new DocumentParserService();
  const chunkingService = new ChunkingService(config);
  const ingestionService = new DocumentIngestionService(
    config,
    repos.documents,
    repos.kbMeta,
    documentParser,
    chunkingService,
    embeddingService,
    chromaService,
    logger,
  );
  const ingestionWorker = new IngestionWorker(
    config,
    repos.jobs,
    repos.documents,
    ingestionService,
    logger,
    () => retrievalService.clearCache(),
  );

  const documentService = new DocumentService(
    config,
    repos.documents,
    repos.jobs,
    courseService,
    chromaService,
    logger,
    () => {
      void ingestionWorker.poll();
    },
    () => retrievalService.clearCache(),
  );

  const searchProcessor = new SearchResultProcessorService(config);
  const safeFetch = hasOverride("safeFetch")
    ? overrides.safeFetch
    : config.SEARCH_FETCH_PAGES
      ? new SafeFetchService(config.SEARCH_FETCH_TIMEOUT_MS, Math.max(config.WEB_MAX_CONTENT_CHARS, 1_200))
      : null;
  const searchProvider = hasOverride("searchProvider") ? overrides.searchProvider : createSearchProvider(config);
  const webSearchService = new WebSearchService(config, searchProvider ?? null, searchProcessor, safeFetch ?? null, logger);
  const searchQueryService = new SearchQueryService(config);
  const conversationService = new ConversationService(repos.conversations, repos.messages);
  const conversationMemory = new ConversationMemoryService(
    config,
    repos.conversations,
    repos.messages,
    llmService,
    promptService,
    logger,
  );
  const tutorService = new TutorService(
    config,
    llmService,
    promptService,
    analyzerService,
    retrievalService,
    webSearchService,
    searchQueryService,
    contextBuilder,
    answerGenerator,
    repos.conversations,
    conversationService,
    repos.messages,
    conversationMemory,
    courseService,
    logger,
  );

  let shutDown = false;
  const shutdown = async (): Promise<void> => {
    if (shutDown) return;
    shutDown = true;
    await ingestionWorker.stop().catch(() => undefined);
    if (!options.pool) await pool.end().catch(() => undefined);
  };

  return {
    config,
    logger,
    pool,
    repos,
    authService,
    courseService,
    documentService,
    documentParser,
    chunkingService,
    embeddingService,
    chromaService,
    retrievalService,
    reranker,
    webSearchService,
    searchProcessor,
    ingestionService,
    ingestionWorker,
    conversationService,
    conversationMemory,
    llmService,
    promptService,
    analyzerService,
    answerGenerator,
    contextBuilder,
    tutorService,
    shutdown,
  };
}
