import { getConfig } from "../config/env.js";
import { createLogger } from "../utils/logger.js";
import { createPool } from "./pool.js";
import { runMigrations } from "./migrate.js";

async function main(): Promise<void> {
  const config = getConfig();
  const logger = createLogger(config);
  const pool = createPool(config, logger);
  try {
    const applied = await runMigrations(pool);
    if (applied.length === 0) {
      logger.info("Database schema is up to date.");
    } else {
      logger.info({ applied }, "Applied database migrations.");
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Migration failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
