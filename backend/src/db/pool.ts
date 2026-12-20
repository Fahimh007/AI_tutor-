import pg from "pg";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../utils/logger.js";

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export function createPool(
  config: Pick<AppConfig, "DATABASE_URL" | "DATABASE_POOL_MAX" | "DATABASE_SSL" | "NODE_ENV">,
  logger?: Logger,
): DbPool {
  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max: config.DATABASE_POOL_MAX,
    ssl: config.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on("error", (error) => {
    logger?.error({ err: error }, "Unexpected idle PostgreSQL client error");
  });
  return pool;
}

/** Runs a callback inside a transaction, rolling back on error. */
export async function withTransaction<T>(pool: DbPool, fn: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback failures; the original error is more useful.
    }
    throw error;
  } finally {
    client.release();
  }
}
