import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { PostgresRateLimitStore } from "@/server/security/postgres-rate-limit-store";
import { getDbClient } from "@/server/db/client";

/**
 * Live PostgreSQL 16 verification of the shared rate-limit store
 * (RATE_LIMIT_STORE=postgres). Proves that parallel hits from what could be
 * multiple app instances can never exceed the configured limit.
 */
describe("PostgresRateLimitStore (shared store, live PostgreSQL)", () => {
  const store = new PostgresRateLimitStore();
  const db = getDbClient();
  const runKey = `test-rl-${randomUUID()}`;

  afterAll(async () => {
    await db.rateLimitHit.deleteMany({
      where: { bucketKey: { startsWith: "test-rl-" } },
    });
  });

  it("allows exactly `limit` hits out of 2x limit concurrent hits (advisory-lock safe)", async () => {
    const limit = 5;
    const now = Date.now();
    const results = await Promise.all(
      Array.from({ length: limit * 2 }, () =>
        store.recordHit({ key: runKey, limit, windowMs: 60_000, nowMs: now })
      )
    );

    const allowed = results.filter((r) => r.allowed);
    const rejected = results.filter((r) => !r.allowed);

    expect(allowed).toHaveLength(limit);
    expect(rejected).toHaveLength(limit);
    for (const rejectedResult of rejected) {
      expect(rejectedResult.remaining).toBe(0);
      expect(rejectedResult.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    }
    const remainingValues = new Set(allowed.map((r) => r.remaining));
    expect(remainingValues.size).toBeGreaterThan(1);
  });

  it("re-allows hits after the window expires", async () => {
    const key = `${runKey}-expiry`;
    const first = await store.recordHit({
      key,
      limit: 1,
      windowMs: 50,
      nowMs: Date.now(),
    });
    expect(first.allowed).toBe(true);

    const blocked = await store.recordHit({
      key,
      limit: 1,
      windowMs: 50,
      nowMs: Date.now(),
    });
    expect(blocked.allowed).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 80));
    const afterWindow = await store.recordHit({
      key,
      limit: 1,
      windowMs: 50,
      nowMs: Date.now(),
    });
    expect(afterWindow.allowed).toBe(true);
  });
});
