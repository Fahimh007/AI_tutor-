/** Dedicated database used only by the integration/API test run (never the dev database). */
export const TEST_DB_NAME = "ai_tutor_test";

/** Rewrites a PostgreSQL connection string to point at the test database. */
export function testDatabaseUrl(baseDatabaseUrl: string): string {
  const url = new URL(baseDatabaseUrl);
  url.pathname = `/${TEST_DB_NAME}`;
  return url.toString();
}

/** Rewrites a PostgreSQL connection string to point at the given maintenance database. */
export function databaseUrlWithName(baseDatabaseUrl: string, databaseName: string): string {
  const url = new URL(baseDatabaseUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}
