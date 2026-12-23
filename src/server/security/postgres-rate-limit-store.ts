import "server-only";
import type { PrismaClient } from "@prisma/client";
import { getDbClient } from "@/server/db/client";
import type {
  RateLimitResult,
} from "@/server/security/rate-limit";
import type { SharedRateLimitHitInput } from "@/server/security/rate-limit-store";

/**
 * Shared sliding-window rate-limit store backed by PostgreSQL
 * (RATE_LIMIT_STORE=postgres). Safe under concurrency: a per-key
 * PostgreSQL advisory transaction lock serializes the expire/count/insert
 * sequence, so multiple application instances sharing one database can
 * never exceed the configured limit.
 */
export class PostgresRateLimitStore {
  private db: PrismaClient;

  constructor(db: PrismaClient = getDbClient()) {
    this.db = db;
  }

  async recordHit(input: SharedRateLimitHitInput): Promise<RateLimitResult> {
    const { key, limit, windowMs, nowMs } = input;
    const cutoff = new Date(nowMs - windowMs);
    const now = new Date(nowMs);

    return this.db.$transaction(async (tx) => {
      // Serialize check-and-record per bucket key (hash to 4-byte int space).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
      await tx.rateLimitHit.deleteMany({
        where: { bucketKey: key, hitAt: { lte: cutoff } },
      });
      const used = await tx.rateLimitHit.count({
        where: { bucketKey: key, hitAt: { gt: cutoff } },
      });

      if (used >= limit) {
        const oldest = await tx.rateLimitHit.findFirst({
          where: { bucketKey: key, hitAt: { gt: cutoff } },
          orderBy: { hitAt: "asc" },
          select: { hitAt: true },
        });
        const retryAfterSeconds = oldest
          ? Math.max(
              1,
              Math.ceil((oldest.hitAt.getTime() + windowMs - nowMs) / 1000)
            )
          : 1;
        return { allowed: false, remaining: 0, retryAfterSeconds };
      }

      await tx.rateLimitHit.create({ data: { bucketKey: key, hitAt: now } });
      return {
        allowed: true,
        remaining: Math.max(0, limit - used - 1),
        retryAfterSeconds: 0,
      };
    });
  }
}

let sharedStore: PostgresRateLimitStore | null = null;

export function getPostgresRateLimitStore(): PostgresRateLimitStore {
  if (!sharedStore) {
    sharedStore = new PostgresRateLimitStore();
  }
  return sharedStore;
}
