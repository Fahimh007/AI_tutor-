import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts", "tests/api/**/*.test.ts"],
    globalSetup: ["tests/helpers/integration-global-setup.ts"],
    setupFiles: ["tests/helpers/integration-setup.ts"],
    env: { RUN_INTEGRATION_TESTS: "true" },
    testTimeout: 60000,
    hookTimeout: 90000,
    fileParallelism: false,
  },
});
