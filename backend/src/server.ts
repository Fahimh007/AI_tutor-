import { createContainer } from "./container.js";
import { getConfig } from "./config/env.js";
import { createApp } from "./app.js";

async function main(): Promise<void> {
  const config = getConfig();
  const container = createContainer({ config });
  const app = createApp(container);

  if (config.INGESTION_INLINE_WORKER) {
    container.ingestionWorker.start();
  }

  const server = app.listen(config.PORT, () => {
    container.logger.info(
      {
        port: config.PORT,
        env: config.NODE_ENV,
        llmConfigured: config.llmConfigured,
        embeddingsConfigured: config.embeddingsConfigured,
        searchConfigured: config.searchConfigured,
      },
      "AI Tutor backend listening",
    );
    if (!config.llmConfigured) {
      container.logger.warn(
        "No chat model is configured yet (LLM_PROVIDER / LLM_MODEL / LLM_API_KEY). Chat requests will return 503 until configured.",
      );
    }
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    container.logger.info({ signal }, "Shutting down");
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await container.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("Failed to start AI Tutor backend:", error instanceof Error ? error.message : error);
  process.exit(1);
});
