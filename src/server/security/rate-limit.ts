import "server-only";
import { RateLimitError } from "@/server/http/errors";
import { sha256Hex } from "@/server/security/crypto";
import { buildRateLimitKey } from "@/server/security/rate-limit-store";
import { getPostgresRateLimitStore } from "@/server/security/postgres-rate-limit-store";
import { getServerEnv } from "@/server/config/env";

export interface RateLimitRule {
  bucket: string;
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

// Default: per-process sliding window map (RATE_LIMIT_STORE=memory). When
// RATE_LIMIT_STORE=postgres, enforceRequestRateLimit switches to the shared
// PostgreSQL store, which is safe across multiple application instances.
const buckets = new Map<string, number[]>();

export function checkRateLimit(
  identifier: string,
  rule: RateLimitRule,
  salt = "kami-rate-limit",
  nowMs = Date.now()
): RateLimitResult {
  const key = `${rule.bucket}:${sha256Hex(`${salt}:${identifier}`)}`;
  const cutoff = nowMs - rule.windowMs;
  const timestamps = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);

  if (timestamps.length >= rule.limit) {
    const oldestInWindow = timestamps[0];
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldestInWindow + rule.windowMs - nowMs) / 1000)
    );
    buckets.set(key, timestamps);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  timestamps.push(nowMs);
  buckets.set(key, timestamps);

  return {
    allowed: true,
    remaining: Math.max(0, rule.limit - timestamps.length),
    retryAfterSeconds: 0,
  };
}

export function enforceRateLimit(
  identifier: string,
  rule: RateLimitRule,
  salt?: string,
  nowMs?: number
): RateLimitResult {
  const result = checkRateLimit(identifier, rule, salt, nowMs);
  if (!result.allowed) {
    throw new RateLimitError(result.retryAfterSeconds);
  }
  return result;
}

export function clearRateLimitBucketsForTests(): void {
  buckets.clear();
}

/**
 * Store-aware rate limiting for route handlers. Uses the shared PostgreSQL
 * sliding-window store when RATE_LIMIT_STORE=postgres — concurrency-safe
 * across app instances via a per-key advisory transaction lock — and falls
 * back to the in-memory window otherwise (identical behaviour to today).
 */
export async function enforceRequestRateLimit(
  identifier: string,
  rule: RateLimitRule,
  salt = "kami-rate-limit"
): Promise<RateLimitResult> {
  const env = getServerEnv();
  if (env.RATE_LIMIT_STORE === "postgres") {
    const key = buildRateLimitKey(rule.bucket, identifier, salt);
    const result = await getPostgresRateLimitStore().recordHit({
      key,
      limit: rule.limit,
      windowMs: rule.windowMs,
      nowMs: Date.now(),
    });
    if (!result.allowed) {
      throw new RateLimitError(result.retryAfterSeconds);
    }
    return result;
  }
  return enforceRateLimit(identifier, rule, salt);
}
