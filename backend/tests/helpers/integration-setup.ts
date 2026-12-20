// Per-file setup for integration tests. Keeps console noise down and guarantees a sane timeout
// for background soft assertions. The heavy lifting lives in integration.ts and the global setup.
process.env.RUN_INTEGRATION_TESTS ??= "true";
