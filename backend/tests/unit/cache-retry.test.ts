import { describe, expect, it, vi } from "vitest";
import { AsyncTtlCache, TtlCache } from "../../src/utils/cache.js";
import { computeBackoffDelay, withRetry } from "../../src/utils/retry.js";

describe("AsyncTtlCache", () => {
  it("loads once for concurrent callers and serves the cached value afterwards", async () => {
    let now = 1_000;
    const cache = new AsyncTtlCache<string, number>({ ttlMs: 500, now: () => now });
    let loads = 0;
    let release!: (value: number) => void;
    const loader = () => {
      loads += 1;
      return new Promise<number>((resolve) => {
        release = resolve;
      });
    };

    const first = cache.getOrLoad("k", loader);
    const second = cache.getOrLoad("k", loader);
    release(42);
    await expect(Promise.all([first, second])).resolves.toEqual([42, 42]);
    expect(loads).toBe(1);

    now += 400;
    await expect(cache.getOrLoad("k", loader)).resolves.toBe(42);
    expect(loads).toBe(1);

    now += 200; // expired (ttl 500ms)
    expect(cache.get("k")).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("deduplicates in-flight loads even when caching is disabled", async () => {
    const cache = new AsyncTtlCache<string, string>({ ttlMs: 0 });
    let loads = 0;
    let release!: (value: string) => void;
    const loader = () => {
      loads += 1;
      return new Promise<string>((resolve) => {
        release = resolve;
      });
    };
    const a = cache.getOrLoad("k", loader);
    const b = cache.getOrLoad("k", loader);
    release("value");
    await expect(Promise.all([a, b])).resolves.toEqual(["value", "value"]);
    expect(loads).toBe(1);
    expect(cache.size).toBe(0);
  });

  it("evicts the least recently used entry beyond maxEntries", () => {
    const cache = new AsyncTtlCache<string, number>({ ttlMs: 10_000, maxEntries: 2, now: () => 0 });
    cache.set("a", 1);
    cache.set("b", 2);
    expect(cache.get("a")).toBe(1); // refreshes recency of "a"
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
    expect(cache.size).toBe(2);
  });

  it("does not cache failed loads and allows a retry", async () => {
    const cache = new AsyncTtlCache<string, number>({ ttlMs: 1_000 });
    await expect(
      cache.getOrLoad("k", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(cache.getOrLoad("k", async () => 7)).resolves.toBe(7);
  });

  it("clear removes cached values and in-flight markers", () => {
    const cache = new AsyncTtlCache<string, number>({ ttlMs: 1_000 });
    cache.set("a", 1);
    cache.clear();
    expect(cache.get("a")).toBeUndefined();
    expect(cache.size).toBe(0);
  });
});

describe("TtlCache", () => {
  it("expires entries, enforces the size bound and supports clear", () => {
    let now = 0;
    const cache = new TtlCache<string, number>({ ttlMs: 100, maxEntries: 2, now: () => now });
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe(2);
    now = 150;
    expect(cache.get("b")).toBeUndefined();
    cache.set("d", 4);
    cache.clear();
    expect(cache.get("d")).toBeUndefined();
  });
});

describe("retry with exponential backoff", () => {
  it("computes jittered exponential delays bounded by maxDelayMs", () => {
    expect(computeBackoffDelay(1, 100, 1_000, () => 0)).toBe(50);
    expect(computeBackoffDelay(1, 100, 1_000, () => 1)).toBe(100);
    expect(computeBackoffDelay(2, 100, 1_000, () => 1)).toBe(200);
    expect(computeBackoffDelay(3, 100, 250, () => 1)).toBe(250);
    // Capped at maxDelayMs first, then jittered into [50%, 100%].
    expect(computeBackoffDelay(10, 100, 1_000, () => 0.5)).toBe(750);
  });

  it("retries retryable failures and returns the first success", async () => {
    const sleeps: number[] = [];
    const onRetry = vi.fn();
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("transient 1"))
      .mockRejectedValueOnce(new Error("transient 2"))
      .mockResolvedValueOnce("ok");

    const result = await withRetry(() => operation(), {
      retries: 2,
      baseDelayMs: 100,
      maxDelayMs: 1_000,
      random: () => 1,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      onRetry,
    });

    expect(result).toBe("ok");
    expect(operation).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([100, 200]);
    expect(onRetry).toHaveBeenCalledTimes(2);
    expect(onRetry.mock.calls[0][1]).toBe(1);
    expect(onRetry.mock.calls[1][1]).toBe(2);
  });

  it("stops after the configured number of retries and rethrows the last error", async () => {
    const operation = vi.fn<() => Promise<never>>().mockRejectedValue(new Error("still failing"));
    const sleep = vi.fn(async () => undefined);
    await expect(withRetry(() => operation(), { retries: 2, sleep, random: () => 1 })).rejects.toThrow("still failing");
    expect(operation).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("does not retry when isRetryable returns false (e.g. aborted requests)", async () => {
    const abort = new Error("aborted");
    abort.name = "AbortError";
    const operation = vi.fn<() => Promise<never>>().mockRejectedValue(abort);
    const sleep = vi.fn(async () => undefined);
    await expect(withRetry(() => operation(), { retries: 3, sleep })).rejects.toBe(abort);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("honours a custom isRetryable predicate", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("retry me"))
      .mockResolvedValueOnce("done");
    const result = await withRetry(() => operation(), {
      retries: 3,
      sleep: async () => undefined,
      isRetryable: (error) => error instanceof Error && error.message === "retry me",
    });
    expect(result).toBe("done");
    expect(operation).toHaveBeenCalledTimes(2);
  });
});
