import pg from "pg";
import { loadConfig } from "../../src/config/env.js";
import { runMigrations } from "../../src/db/migrate.js";
import { TEST_DB_NAME, databaseUrlWithName, testDatabaseUrl } from "./test-db.js";

/**
 * Vitest global setup for integration tests: recreates the dedicated `ai_tutor_test` database
 * from the configured PostgreSQL server and applies all SQL migrations. The development database
 * is never touched.
 */
export default async function setup(): Promise<void> {
  // Importing env.ts loaded the repository-root .env into process.env (real env wins).
  const rootConfig = loadConfig({ ...process.env, NODE_ENV: "test", LOG_LEVEL: "silent" });
  const adminUrl = databaseUrlWithName(rootConfig.DATABASE_URL, "postgres");
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB_NAME} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB_NAME}`);
  } finally {
    await admin.end();
  }

  const testConfig = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: testDatabaseUrl(rootConfig.DATABASE_URL),
  });
  const pool = new pg.Pool({ connectionString: testConfig.DATABASE_URL, max: 2 });
  try {
    await runMigrations(pool);
  } finally {
    await pool.end();
  }
}
