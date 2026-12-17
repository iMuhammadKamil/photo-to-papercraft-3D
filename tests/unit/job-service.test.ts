import { Prisma, type GenerationJobStatus, type GenerationStageStatus, type QualityLevel } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from "@/server/http/errors";
import {
  JOB_ENGINE_CONSTANTS,
  assertJobAccess,
  cancelGenerationJob,
  completeGenerationJob,
  completeJobStageWithCheckpoint,
  createGenerationJob,
  failJobStage,
  prepareEligibleJobRetry,
  startJobStage,
} from "@/server/jobs/job-service";

interface InMemoryJobState {
  job: {
    id: string;
    userId: string | null;
    guestSessionId: string | null;
    uploadedImageId: string;
    qualityLevel: QualityLevel;
    status: GenerationJobStatus;
    currentStage: number;
    isRetryEligible: boolean;
    retryCount: number;
    errorCode: string | null;
    userFacingError: string | null;
    checkpointJson: Prisma.JsonValue | null;
    totalCostUsd: Prisma.Decimal;
    startedAt: Date | null;
    completedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  } | null;
  stages: Array<{
    stageNumber: number;
    stageCode: string;
    stageLabel: string;
    status: GenerationStageStatus;
    providerUsed: string | null;
    attemptCount: number;
    durationMs: number | null;
    errorDetail: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
  }>;
  ledger: Array<{
    engineType: string;
    providerName: string;
    costUsd: Prisma.Decimal;
    succeeded: boolean;
  }>;
  monthlyUsed: number;
}

function createStatefulJobMockDb() {
  const state: InMemoryJobState = {
    job: null,
    stages: [],
    ledger: [],
    monthlyUsed: 0,
  };

  const snapshotWithStages = () =>
    state.job
      ? {
          ...state.job,
          stages: state.stages
            .map((s) => ({ ...s }))
            .sort((a, b) => a.stageNumber - b.stageNumber),
        }
      : null;

  const db = {
    state,
    systemSetting: {
      findMany: vi.fn(async () => []),
    },
    monthlyUsageQuota: {
      createMany: vi.fn(async () => ({ count: 1 })),
      updateMany: vi.fn(async ({ where }: { where: { successfulGenerations: { lt: number } } }) => {
        if (state.monthlyUsed < where.successfulGenerations.lt) {
          state.monthlyUsed += 1;
          return { count: 1 };
        }
        return { count: 0 };
      }),
      findUnique: vi.fn(async () => ({
        successfulGenerations: state.monthlyUsed,
      })),
    },
    providerUsageLedger: {
      create: vi.fn(async ({ data }: { data: { engineType: string; providerName: string; costUsd: Prisma.Decimal; succeeded: boolean } }) => {
        state.ledger.push({
          engineType: data.engineType,
          providerName: data.providerName,
          costUsd: new Prisma.Decimal(data.costUsd),
          succeeded: data.succeeded,
        });
        return data;
      }),
    },
    generationJobStage: {
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { jobId_stageNumber: { stageNumber: number } };
          data: Record<string, unknown>;
        }) => {
          const st = state.stages.find(
            (s) => s.stageNumber === where.jobId_stageNumber.stageNumber
          );
          if (!st) throw new Error("Stage missing");
          for (const [k, v] of Object.entries(data)) {
            if (
              k === "attemptCount" &&
              v &&
              typeof v === "object" &&
              "increment" in (v as Record<string, number>)
            ) {
              st.attemptCount += (v as { increment: number }).increment;
            } else if (v !== undefined) {
              (st as Record<string, unknown>)[k] = v;
            }
          }
          return { ...st };
        }
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: {
            stageNumber: { gte: number };
            status: { not: GenerationStageStatus };
          };
          data: Record<string, unknown>;
        }) => {
          let count = 0;
          for (const st of state.stages) {
            if (
              st.stageNumber >= where.stageNumber.gte &&
              st.status !== where.status.not
            ) {
              Object.assign(st, data);
              count += 1;
            }
          }
          return { count };
        }
      ),
    },
    generationJob: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date("2026-12-16T12:00:00Z");
        const createdStages = (
          data.stages as { create: Array<Record<string, unknown>> }
        ).create;
        state.stages = createdStages.map((s) => ({
          stageNumber: s.stageNumber as number,
          stageCode: s.stageCode as string,
          stageLabel: s.stageLabel as string,
          status: s.status as GenerationStageStatus,
          providerUsed: null,
          attemptCount: (s.attemptCount as number | undefined) ?? 0,
          durationMs: (s.durationMs as number | undefined) ?? null,
          errorDetail: null,
          startedAt: (s.startedAt as Date | undefined) ?? null,
          completedAt: (s.completedAt as Date | undefined) ?? null,
        }));
        state.job = {
          id: "job-1",
          userId: (data.userId as string | null) ?? null,
          guestSessionId: (data.guestSessionId as string | null) ?? null,
          uploadedImageId: data.uploadedImageId as string,
          qualityLevel: data.qualityLevel as QualityLevel,
          status: data.status as GenerationJobStatus,
          currentStage: data.currentStage as number,
          isRetryEligible: false,
          retryCount: 0,
          errorCode: null,
          userFacingError: null,
          checkpointJson: (data.checkpointJson as Prisma.JsonValue) ?? null,
          totalCostUsd: new Prisma.Decimal(0),
          startedAt: null,
          completedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        return snapshotWithStages();
      }),
      findUnique: vi.fn(async () => snapshotWithStages()),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (!state.job) throw new Error("Job missing");
        for (const [k, v] of Object.entries(data)) {
          if (
            k === "retryCount" &&
            v &&
            typeof v === "object" &&
            "increment" in (v as Record<string, number>)
          ) {
            state.job.retryCount += (v as { increment: number }).increment;
          } else if (
            k === "totalCostUsd" &&
            v &&
            typeof v === "object" &&
            "increment" in (v as Record<string, Prisma.Decimal>)
          ) {
            state.job.totalCostUsd = state.job.totalCostUsd.plus(
              (v as { increment: Prisma.Decimal }).increment
            );
          } else if (v !== undefined) {
            (state.job as Record<string, unknown>)[k] = v;
          }
        }
        state.job.updatedAt = new Date();
        return snapshotWithStages();
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };

  return db;
}

describe("Job Ownership & RBAC Checks (assertJobAccess)", () => {
  it("enforces user, guest, and admin access boundaries", () => {
    const userJob = { userId: "u-1", guestSessionId: null };
    const guestJob = { userId: null, guestSessionId: "g-1" };

    expect(() =>
      assertJobAccess(userJob, { kind: "anonymous" })
    ).toThrow(UnauthorizedError);

    expect(
      assertJobAccess(userJob, {
        kind: "user",
        user: {
          id: "u-1",
          email: "u@test.local",
          name: null,
          role: "USER",
          status: "ACTIVE",
          emailVerified: true,
        },
      })
    ).toEqual({ accessMode: "owner-user" });

    expect(() =>
      assertJobAccess(userJob, {
        kind: "user",
        user: {
          id: "u-2",
          email: "u2@test.local",
          name: null,
          role: "USER",
          status: "ACTIVE",
          emailVerified: true,
        },
      })
    ).toThrow(ForbiddenError);

    expect(
      assertJobAccess(guestJob, {
        kind: "guest",
        guest: { id: "g-1", demoGenerationsRemaining: 0 },
      })
    ).toEqual({ accessMode: "owner-guest" });

    expect(() =>
      assertJobAccess(guestJob, {
        kind: "guest",
        guest: { id: "g-other", demoGenerationsRemaining: 1 },
      })
    ).toThrow(ForbiddenError);

    expect(
      assertJobAccess(userJob, {
        kind: "user",
        user: {
          id: "admin-1",
          email: "a@test.local",
          name: null,
          role: "ADMIN",
          status: "ACTIVE",
          emailVerified: true,
        },
      })
    ).toEqual({ accessMode: "admin" });

    expect(() =>
      assertJobAccess(
        userJob,
        {
          kind: "user",
          user: {
            id: "admin-1",
            email: "a@test.local",
            name: null,
            role: "ADMIN",
            status: "ACTIVE",
            emailVerified: true,
          },
        },
        { allowAdmin: false }
      )
    ).toThrow(ForbiddenError);
  });
});

describe("9-Stage State Machine, Checkpointing, Quota Safety & Duplicate-Charge Prevention", () => {
  it("requires exactly one owner (userId XOR guestSessionId) and initializes all 9 canonical stages", async () => {
    const db = createStatefulJobMockDb();

    await expect(
      createGenerationJob(
        { uploadedImageId: "img-1", qualityLevel: "STANDARD" },
        db as never
      )
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      createGenerationJob(
        {
          uploadedImageId: "img-1",
          qualityLevel: "STANDARD",
          userId: "u-1",
          guestSessionId: "g-1",
        },
        db as never
      )
    ).rejects.toBeInstanceOf(ValidationError);

    const job = await createGenerationJob(
      {
        uploadedImageId: "img-1",
        qualityLevel: "DETAILED",
        userId: "u-1",
        markUploadStageCompleted: true,
        uploadStageCheckpoint: { storageKey: "private/uploads/u-1/job-1/orig.png" },
      },
      db as never
    );

    expect(job.qualityLevel).toBe("DETAILED");
    expect(job.stages).toHaveLength(9);
    expect(job.stages[0]).toMatchObject({
      stageNumber: 1,
      stageCode: "IMAGE_UPLOADING",
      status: "COMPLETED",
    });
    expect(job.currentStage).toBe(2);
    expect(db.state.monthlyUsed).toBe(0); // Upfront creation NEVER consumes monthly quota
  });

  it("preserves completed paid stages across transient failure + retry, prevents duplicate charges, and consumes quota only on Stage 9 completion", async () => {
    const db = createStatefulJobMockDb();

    const created = await createGenerationJob(
      {
        uploadedImageId: "img-1",
        qualityLevel: "STANDARD",
        userId: "u-1",
        markUploadStageCompleted: true,
        uploadStageCheckpoint: { storageKey: "private/uploads/u-1/job-1/orig.png" },
      },
      db as never
    );

    // Complete paid AI stages 2 (Vision), 3 (Learning), and 4 (Image-to-3D)
    for (const [num, engineType, cost, artifact] of [
      [2, "VISION", "0.002000", { subjectCategory: "ANIMAL" }],
      [3, "LEARNING", "0.003000", { overview: "Corgi facts" }],
      [4, "IMAGE_TO_3D", "0.250000", { rawGlbKey: "private/jobs/job-1/raw.glb" }],
    ] as const) {
      const started = await startJobStage({
        jobId: created.id,
        stageNumber: num,
        providerUsed: "primary",
        db: db as never,
      });
      expect(started.skippedCompleted).toBe(false);

      await completeJobStageWithCheckpoint({
        jobId: created.id,
        stageNumber: num,
        checkpointData: artifact,
        providerUsed: "primary",
        usage: {
          engineType,
          providerName: "primary",
          costUsd: cost,
          httpStatus: 200,
          succeeded: true,
        },
        db: db as never,
      });
    }

    // Accidental duplicate complete call on Stage 4 must NOT double-bill the ledger
    await completeJobStageWithCheckpoint({
      jobId: created.id,
      stageNumber: 4,
      checkpointData: { rawGlbKey: "private/jobs/job-1/raw.glb" },
      usage: {
        engineType: "IMAGE_TO_3D",
        providerName: "primary",
        costUsd: "0.250000",
        httpStatus: 200,
        succeeded: true,
      },
      db: db as never,
    });
    expect(db.state.ledger).toHaveLength(3);
    expect(db.state.job?.totalCostUsd.toFixed(6)).toBe("0.255000");

    // Stage 5 (Geometry Processing) fails transiently with HTTP 503
    await startJobStage({
      jobId: created.id,
      stageNumber: 5,
      db: db as never,
    });
    const failedJob = await failJobStage({
      jobId: created.id,
      stageNumber: 5,
      errorCode: "WORKER_TIMEOUT",
      userFacingError: "Geometry worker timed out.",
      httpStatus: 503,
      db: db as never,
    });

    expect(failedJob.status).toBe("FAILED");
    expect(failedJob.isRetryEligible).toBe(true);
    expect(db.state.monthlyUsed).toBe(0); // Failed job consumed ZERO monthly quota

    // Prepare retry -> resumes at Stage 5, keeping Stages 1..4 COMPLETED & checkpoints intact
    const retried = await prepareEligibleJobRetry({
      jobId: created.id,
      db: db as never,
    });
    expect(retried.resumeFromStage).toBe(5);
    expect(retried.job.retryCount).toBe(1);
    expect(retried.job.checkpoint.stages.MODEL_3D_GENERATING).toEqual({
      rawGlbKey: "private/jobs/job-1/raw.glb",
    });
    expect(
      retried.job.stages.filter((s) => s.stageNumber <= 4).every((s) => s.status === "COMPLETED")
    ).toBe(true);

    // Even if a caller calls startJobStage on Stage 4 during retry, it skips without re-running!
    const skippedPaidStage = await startJobStage({
      jobId: created.id,
      stageNumber: 4,
      db: db as never,
    });
    expect(skippedPaidStage.skippedCompleted).toBe(true);
    expect(skippedPaidStage.stageCheckpoint).toEqual({
      rawGlbKey: "private/jobs/job-1/raw.glb",
    });

    // Finish stages 5..8, then complete Stage 9
    for (const num of [5, 6, 7, 8] as const) {
      await startJobStage({ jobId: created.id, stageNumber: num, db: db as never });
      await completeJobStageWithCheckpoint({
        jobId: created.id,
        stageNumber: num,
        checkpointData: { ok: num },
        db: db as never,
      });
    }

    const done = await completeGenerationJob({
      jobId: created.id,
      finalCheckpointData: { projectId: "proj-1" },
      db: db as never,
    });

    expect(done.transitionedNow).toBe(true);
    expect(done.job.status).toBe("COMPLETED");
    expect(done.job.currentStage).toBe(9);
    expect(db.state.monthlyUsed).toBe(1); // Consumed exactly 1 credit upon full completion
    expect(db.state.job?.totalCostUsd.toFixed(6)).toBe("0.255000"); // Zero duplicate charges

    // Idempotent second completeGenerationJob call does not consume a second quota credit
    const doneAgain = await completeGenerationJob({
      jobId: created.id,
      db: db as never,
    });
    expect(doneAgain.transitionedNow).toBe(false);
    expect(db.state.monthlyUsed).toBe(1);
  });

  it("marks non-transient failures (401/402/422) and retry-exhausted jobs as non-retryable and never consumes quota on failure or cancel", async () => {
    const db = createStatefulJobMockDb();
    const created = await createGenerationJob(
      {
        uploadedImageId: "img-1",
        qualityLevel: "SIMPLE",
        userId: "u-1",
      },
      db as never
    );

    // 422 Unsupported image -> isRetryEligible = false immediately (§4.2 & §15.2)
    await startJobStage({ jobId: created.id, stageNumber: 2, db: db as never });
    const unsupportedFail = await failJobStage({
      jobId: created.id,
      stageNumber: 2,
      errorCode: "UNSUPPORTED_IMAGE",
      userFacingError: "Image is too blurry to reconstruct.",
      httpStatus: 422,
      db: db as never,
    });
    expect(unsupportedFail.isRetryEligible).toBe(false);

    await expect(
      prepareEligibleJobRetry({ jobId: created.id, db: db as never })
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Exhaust MAX_JOB_RETRIES (3) on transient 503 failures
    db.state.job!.retryCount = JOB_ENGINE_CONSTANTS.MAX_JOB_RETRIES;
    const exhaustedFail = await failJobStage({
      jobId: created.id,
      stageNumber: 2,
      errorCode: "UPSTREAM_503",
      userFacingError: "Provider unavailable.",
      httpStatus: 503,
      db: db as never,
    });
    expect(exhaustedFail.isRetryEligible).toBe(false);

    // Cancel leaves quota untouched and blocks subsequent stage starts
    const canceled = await cancelGenerationJob({
      jobId: created.id,
      db: db as never,
    });
    expect(canceled.status).toBe("CANCELED");
    expect(db.state.monthlyUsed).toBe(0);

    await expect(
      startJobStage({ jobId: created.id, stageNumber: 2, db: db as never })
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
