import { loadEnvConfig } from "@next/env";
import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { STORAGE_FULL_MESSAGE } from "@/server/config/constants";
import { getDbClient } from "@/server/db/client";
import { QuotaExceededError, StorageFullError } from "@/server/http/errors";
import {
  assertGenerationQuotaAvailable,
  consumeMonthlyGenerationQuota,
  withProjectStorageSlot,
} from "@/server/quotas/quota-service";

loadEnvConfig(process.cwd());

const db = getDbClient();
const runId = crypto.randomUUID().slice(0, 8);
const createdUserIds: string[] = [];

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.project.deleteMany({ where: { userId: { in: createdUserIds } } });
    await db.generationJob.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await db.uploadedImage.deleteMany({
      where: { ownerUserId: { in: createdUserIds } },
    });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await db.$disconnect();
});

describe("Live PostgreSQL 16 Concurrency-Safe Quotas & 5-Project Storage Guard", () => {
  it("allows exactly 5 of 10 parallel monthly quota consumptions against a limit of 5", async () => {
    const user = await db.user.create({
      data: { email: `quota-race-${runId}@test.local` },
      select: { id: true },
    });
    createdUserIds.push(user.id);

    const now = new Date("2026-12-16T12:00:00Z");
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        consumeMonthlyGenerationQuota(user.id, db, { now, limitOverride: 5 })
      )
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected"
    );

    expect(fulfilled).toHaveLength(5);
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(QuotaExceededError);
    }

    const row = await db.monthlyUsageQuota.findUnique({
      where: {
        userId_yearMonth: { userId: user.id, yearMonth: "2026-12" },
      },
    });
    expect(row?.successfulGenerations).toBe(5);

    await expect(
      assertGenerationQuotaAvailable(user.id, db, now)
    ).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it("allows exactly 5 of 10 parallel project saves against a 5-project storage limit", async () => {
    const user = await db.user.create({
      data: { email: `storage-race-${runId}@test.local` },
      select: { id: true },
    });
    createdUserIds.push(user.id);

    // Pre-create 10 distinct (UploadedImage, GenerationJob) pairs ready to auto-save
    const fixtures = await Promise.all(
      Array.from({ length: 10 }, async (_, idx) => {
        const img = await db.uploadedImage.create({
          data: {
            ownerUserId: user.id,
            storageKey: `private/uploads/${user.id}/${runId}-${idx}.png`,
            originalFileName: `sample-${idx}.png`,
            mimeType: "image/png",
            sizeBytes: 1024,
            sha256Hash: "a".repeat(64),
            suitabilityStatus: "ELIGIBLE",
          },
          select: { id: true },
        });
        const job = await db.generationJob.create({
          data: {
            userId: user.id,
            uploadedImageId: img.id,
            qualityLevel: "STANDARD",
            status: "COMPLETED",
            currentStage: 9,
          },
          select: { id: true },
        });
        return { idx, uploadedImageId: img.id, generationJobId: job.id };
      })
    );

    const results = await Promise.allSettled(
      fixtures.map((f) =>
        withProjectStorageSlot(
          user.id,
          async (tx) =>
            tx.project.create({
              data: {
                userId: user.id,
                generationJobId: f.generationJobId,
                uploadedImageId: f.uploadedImageId,
                title: `Concurrent Project ${f.idx}`,
                qualityLevel: "STANDARD",
                subjectSummary: "Summary",
                educationalOverview: "Overview",
              },
              select: { id: true },
            }),
          { client: db, maxProjectsOverride: 5 }
        )
      )
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected"
    );

    expect(fulfilled).toHaveLength(5);
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(StorageFullError);
      expect((r.reason as StorageFullError).message).toBe(STORAGE_FULL_MESSAGE);
    }

    const persistedCount = await db.project.count({ where: { userId: user.id } });
    expect(persistedCount).toBe(5);

    await expect(
      assertGenerationQuotaAvailable(user.id, db)
    ).rejects.toBeInstanceOf(StorageFullError);
  });
});
