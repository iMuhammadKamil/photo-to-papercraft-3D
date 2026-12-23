-- Additive migration: shared PostgreSQL rate-limit store (RATE_LIMIT_STORE=postgres).
-- Creates a standalone table only; no existing table, column or row is touched.

CREATE TABLE "rate_limit_hits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "bucket_key" TEXT NOT NULL,
    "hit_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rate_limit_hits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "rate_limit_hits_bucket_key_hit_at_idx" ON "rate_limit_hits"("bucket_key", "hit_at");
