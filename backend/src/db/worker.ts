import { createContainer } from "../container.js";
import { getConfig } from "../config/env.js";

/**
 * Standalone ingestion worker entrypoint (`npm run worker`).
 * Use this when the API server runs with INGESTION_INLINE_WORKER=false (e.g. scaled deployments).
 */
async function main(): Promise<void> {
  const config = getConfig();
  const container = createContainer({ config });
  container.ingestionWorker.start();
  container.logger.info("Standalone ingestion worker running");
  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    container.logger.info({ signal }, "Stopping ingestion worker");
    await container.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("Failed to start ingestion worker:", error instanceof Error ? error.message : error);
  process.exit(1);
});
