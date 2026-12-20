import type { DbPool } from "../../db/pool.js";
import type { KnowledgeBaseMetaRecord } from "../types.js";
import { toIso } from "./mappers.js";

interface MetaRow {
  embedding_provider: string;
  embedding_model: string;
  embedding_dimension: number | null;
  chunk_size_tokens: number | null;
  chunk_overlap_tokens: number | null;
  updated_at: Date | string;
}

export class KnowledgeBaseMetaRepository {
  constructor(private readonly pool: DbPool) {}

  async get(): Promise<KnowledgeBaseMetaRecord | null> {
    const result = await this.pool.query<MetaRow>("SELECT * FROM knowledge_base_meta WHERE id = 1");
    const row = result.rows[0];
    if (!row) return null;
    return {
      embeddingProvider: row.embedding_provider,
      embeddingModel: row.embedding_model,
      embeddingDimension: row.embedding_dimension,
      chunkSizeTokens: row.chunk_size_tokens,
      chunkOverlapTokens: row.chunk_overlap_tokens,
      updatedAt: toIso(row.updated_at)!,
    };
  }

  async upsert(input: {
    embeddingProvider: string;
    embeddingModel: string;
    embeddingDimension: number | null;
    chunkSizeTokens: number;
    chunkOverlapTokens: number;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO knowledge_base_meta (id, embedding_provider, embedding_model, embedding_dimension, chunk_size_tokens, chunk_overlap_tokens, updated_at)
       VALUES (1, $1, $2, $3, $4, $5, now())
       ON CONFLICT (id) DO UPDATE SET
         embedding_provider = EXCLUDED.embedding_provider,
         embedding_model = EXCLUDED.embedding_model,
         embedding_dimension = EXCLUDED.embedding_dimension,
         chunk_size_tokens = EXCLUDED.chunk_size_tokens,
         chunk_overlap_tokens = EXCLUDED.chunk_overlap_tokens,
         updated_at = now()`,
      [
        input.embeddingProvider,
        input.embeddingModel,
        input.embeddingDimension,
        input.chunkSizeTokens,
        input.chunkOverlapTokens,
      ],
    );
  }

  async clear(): Promise<void> {
    await this.pool.query("DELETE FROM knowledge_base_meta WHERE id = 1");
  }
}
