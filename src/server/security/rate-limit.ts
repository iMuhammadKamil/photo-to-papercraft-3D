import "server-only";
import { RateLimitError } from "@/server/http/errors";
import { sha256Hex } from "@/server/security/crypto";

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

// shortcut: per-process sliding window map, upgrade to shared PostgreSQL rate-limit table when scaling multi-instance Vercel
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
