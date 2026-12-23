import "server-only";
import { sha256Hex } from "@/server/security/crypto";
import type { RateLimitResult } from "@/server/security/rate-limit";

export interface SharedRateLimitHitInput {
  /** Fully qualified, already-salted bucket key. */
  key: string;
  limit: number;
  windowMs: number;
  nowMs: number;
}

/**
 * Contract for a rate-limit store shared across application instances.
 * recordHit atomically records one hit and returns the sliding-window
 * decision, so parallel instances can never exceed the configured limit.
 */
export interface RateLimitStore {
  recordHit(input: SharedRateLimitHitInput): Promise<RateLimitResult>;
}

/**
 * Default per-process sliding-window store. Identical behaviour to the
 * original module-level Map implementation; selected via
 * RATE_LIMIT_STORE=memory (the default).
 */
export class InMemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, number[]>();

  async recordHit(input: SharedRateLimitHitInput): Promise<RateLimitResult> {
    const { key, limit, windowMs, nowMs } = input;
    const cutoff = nowMs - windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= limit) {
      const oldestInWindow = timestamps[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldestInWindow + windowMs - nowMs) / 1000)
      );
      this.buckets.set(key, timestamps);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    timestamps.push(nowMs);
    this.buckets.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, limit - timestamps.length),
      retryAfterSeconds: 0,
    };
  }

  clear(): void {
    this.buckets.clear();
  }
}

export function buildRateLimitKey(
  bucket: string,
  identifier: string,
  salt: string
): string {
  return `${bucket}:${sha256Hex(`${salt}:${identifier}`)}`;
}
