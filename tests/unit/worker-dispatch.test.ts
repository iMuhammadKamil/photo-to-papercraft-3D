import crypto from "node:crypto";
import { Prisma, type GenerationJobStatus, type GenerationStageStatus, type QualityLevel } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseServerEnv, resetServerEnvCacheForTests } from "@/server/config/env";
import {
  ServiceUnavailableError,
  UnauthorizedError,
} from "@/server/http/errors";
import {
  createGenerationJob,
  prepareEligibleJobRetry,
} from "@/server/jobs/job-service";
import {
  StageExecutionFailureError,
  registerStageExecutors,
  resetStageExecutorsForTests,
  resetTerminalJobHooksForTests,
  runGenerationPipeline,
  type StageExecutorMap,
} from "@/server/jobs/pipeline-runner";
import {
  LocalInProcessQueueAdapter,
  RemoteWorkerQueueAdapter,
  WORKER_AUTH_CONSTANTS,
  createJobQueueDispatcher,
  signWorkerPayload,
  verifyWorkerRequestSignature,
} from "@/server/jobs/worker-dispatcher";

const { getDbClientMock } = vi.hoisted(() => ({
  getDbClientMock: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getDbClient: getDbClientMock }));

const SAMPLE_JOB_UUID = "11111111-1111-4111-8111-111111111111";
const SAMPLE_IMG_UUID = "22222222-2222-4222-8222-222222222222";
const WORKER_SECRET = "worker-shared-secret-key-at-least-16";

function createPipelineMockDb() {
  const state = {
    job: null as {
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
    } | null,
    stages: [] as Array<{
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
    }>,
    monthlyUsed: 0,
  };

  const snapshot = () =>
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
    user: { findMany: vi.fn(async () => []) },
    systemSetting: { findMany: vi.fn(async () => []) },
    monthlyUsageQuota: {
      createMany: vi.fn(async () => ({ count: 1 })),
      updateMany: vi.fn(async () => {
        state.monthlyUsed += 1;
        return { count: 1 };
      }),
      findUnique: vi.fn(async () => ({
        successfulGenerations: state.monthlyUsed,
      })),
    },
    providerUsageLedger: {
      create: vi.fn(async ({ data }: { data: unknown }) => data),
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
          if (!st) throw new Error("Stage not found");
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
        const now = new Date();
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
          id: SAMPLE_JOB_UUID,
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
        return snapshot();
      }),
      findUnique: vi.fn(async () => snapshot()),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; status: GenerationJobStatus };
          data: Record<string, unknown>;
        }) => {
          if (
            state.job &&
            state.job.id === where.id &&
            state.job.status === where.status
          ) {
            Object.assign(state.job, data);
            return { count: 1 };
          }
          return { count: 0 };
        }
      ),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (!state.job) throw new Error("Job not found");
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
        return snapshot();
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };

  return db;
}

function buildAllSuccessExecutors(executedStages: number[]): StageExecutorMap {
  const map: StageExecutorMap = {};
  for (const num of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
    map[num] = async () => {
      executedStages.push(num);
      return {
        checkpointData: { [`stage_${num}`]: "done" },
        providerUsed: `engine-${num}`,
      };
    };
  }
  return map;
}

beforeEach(() => {
  vi.stubEnv(
    "DATABASE_URL",
    "postgresql://kami_user:pw@localhost:5432/kami_studio?schema=public"
  );
  vi.stubEnv("WORKER_SHARED_SECRET", WORKER_SECRET);
  resetServerEnvCacheForTests();
  resetStageExecutorsForTests();
  resetTerminalJobHooksForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetServerEnvCacheForTests();
  resetStageExecutorsForTests();
  resetTerminalJobHooksForTests();
});

describe("Worker HMAC-SHA256 Authentication & Queue Dispatcher Config", () => {
  it("verifies valid HMAC signatures and rejects missing, tampered, or replay-expired timestamps", () => {
    const body = JSON.stringify({ jobId: SAMPLE_JOB_UUID });
    const nowMs = 1_750_000_000_000;
    const sig = signWorkerPayload(body, nowMs, WORKER_SECRET);

    expect(() =>
      verifyWorkerRequestSignature({
        rawBody: body,
        timestampHeader: String(nowMs),
        signatureHeader: sig,
        sharedSecret: WORKER_SECRET,
        nowMs: nowMs + 10_000,
      })
    ).not.toThrow();

    // Tampered body
    expect(() =>
      verifyWorkerRequestSignature({
        rawBody: `${body} `,
        timestampHeader: String(nowMs),
        signatureHeader: sig,
        sharedSecret: WORKER_SECRET,
        nowMs,
      })
    ).toThrow(UnauthorizedError);

    // Expired (> 5 minutes)
    expect(() =>
      verifyWorkerRequestSignature({
        rawBody: body,
        timestampHeader: String(nowMs),
        signatureHeader: sig,
        sharedSecret: WORKER_SECRET,
        nowMs: nowMs + WORKER_AUTH_CONSTANTS.MAX_CLOCK_SKEW_MS + 1,
      })
    ).toThrow(UnauthorizedError);

    // Missing server secret -> 503 fail-safe
    expect(() =>
      verifyWorkerRequestSignature({
        rawBody: body,
        timestampHeader: String(nowMs),
        signatureHeader: sig,
        sharedSecret: undefined,
        nowMs,
      })
    ).toThrow(ServiceUnavailableError);
  });

  it("fails safely in production when Railway/remote worker env vars are missing or partial", () => {
    const validKey = crypto.randomBytes(32).toString("base64");
    const prodNoWorker = parseServerEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@ep.neon.tech/kami",
      SERVER_ENCRYPTION_KEY: validKey,
      AUTH_SECRET: crypto.randomBytes(32).toString("base64"),
      RATE_LIMIT_SALT: "prod-salt-1234",
    });

    expect(() => createJobQueueDispatcher(prodNoWorker)).toThrow(
      ServiceUnavailableError
    );

    const partialDev = parseServerEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://u:p@localhost:5432/kami",
      WORKER_BASE_URL: "https://worker.kami.internal",
      // Missing WORKER_SHARED_SECRET
    });
    expect(() => createJobQueueDispatcher(partialDev)).toThrow(
      ServiceUnavailableError
    );

    vi.stubEnv("NODE_ENV", "production");
    expect(() => new LocalInProcessQueueAdapter()).toThrow(
      ServiceUnavailableError
    );
  });

  it("dispatches signed requests via RemoteWorkerQueueAdapter", async () => {
    const db = createPipelineMockDb();
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const remote = new RemoteWorkerQueueAdapter({
      workerBaseUrl: "https://worker.kami.internal/",
      sharedSecret: WORKER_SECRET,
      fetchImpl: fetchMock as never,
      db: db as never,
    });

    await remote.enqueueGeneration({
      jobId: SAMPLE_JOB_UUID,
      uploadedImageId: SAMPLE_IMG_UUID,
      qualityLevel: "STANDARD",
      resumeFromStage: 2,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://worker.kami.internal/execute");
    const headers = init.headers as Record<string, string>;
    expect(() =>
      verifyWorkerRequestSignature({
        rawBody: String(init.body),
        timestampHeader: headers[WORKER_AUTH_CONSTANTS.TIMESTAMP_HEADER],
        signatureHeader: headers[WORKER_AUTH_CONSTANTS.SIGNATURE_HEADER],
        sharedSecret: WORKER_SECRET,
      })
    ).not.toThrow();
  });
});

describe("Pipeline Runner & POST /api/internal/worker/execute", () => {
  it("runs stages 2..9 end-to-end, ignores duplicate concurrent claims, and skips already-completed stages on retry", async () => {
    const db = createPipelineMockDb();
    await createGenerationJob(
      {
        uploadedImageId: SAMPLE_IMG_UUID,
        qualityLevel: "STANDARD",
        userId: "u-1",
        markUploadStageCompleted: true,
      },
      db as never
    );

    const executedStages: number[] = [];
    const executors = buildAllSuccessExecutors(executedStages);

    // Fail transiently at Stage 5 on the first run
    let failStage5Once = true;
    executors[5] = async () => {
      executedStages.push(5);
      if (failStage5Once) {
        failStage5Once = false;
        throw new StageExecutionFailureError({
          errorCode: "GEOMETRY_TIMEOUT",
          userFacingError: "Geometry worker timed out.",
          httpStatus: 503,
        });
      }
      return { checkpointData: { stage_5: "repaired" } };
    };

    const terminalEvents: string[] = [];
    const firstRun = await runGenerationPipeline({
      jobId: SAMPLE_JOB_UUID,
      resumeFromStage: 2,
      executors,
      onTerminal: async ({ terminalStatus }) => {
        terminalEvents.push(terminalStatus);
      },
      db: db as never,
    });

    expect(firstRun.claimed).toBe(true);
    expect(firstRun.job.status).toBe("FAILED");
    expect(firstRun.job.isRetryEligible).toBe(true);
    expect(executedStages).toEqual([2, 3, 4, 5]);
    expect(terminalEvents).toEqual(["FAILED"]);

    // Duplicate delivery while status !== PENDING returns claimed: false immediately
    const duplicateDelivery = await runGenerationPipeline({
      jobId: SAMPLE_JOB_UUID,
      executors,
      db: db as never,
    });
    expect(duplicateDelivery.claimed).toBe(false);
    expect(executedStages).toEqual([2, 3, 4, 5]);

    // Prepare retry and run again -> Stages 1..4 NEVER execute again
    const retryPrep = await prepareEligibleJobRetry({
      jobId: SAMPLE_JOB_UUID,
      db: db as never,
    });
    expect(retryPrep.resumeFromStage).toBe(5);

    const secondRun = await runGenerationPipeline({
      jobId: SAMPLE_JOB_UUID,
      resumeFromStage: 1, // Even if caller passes 1, COMPLETED stages 1..4 are skipped!
      executors,
      onTerminal: async ({ terminalStatus }) => {
        terminalEvents.push(terminalStatus);
      },
      db: db as never,
    });

    expect(secondRun.claimed).toBe(true);
    expect(secondRun.job.status).toBe("COMPLETED");
    expect(secondRun.job.currentStage).toBe(9);
    expect(executedStages).toEqual([2, 3, 4, 5, 5, 6, 7, 8]);
    expect(terminalEvents).toEqual(["FAILED", "COMPLETED"]);
    expect(db.state.monthlyUsed).toBe(1);
  });

  it("authenticates POST /api/internal/worker/execute, runs pipeline + deletion sweep, and blocks unsigned calls with 401", async () => {
    const db = createPipelineMockDb();
    getDbClientMock.mockReturnValue(db);

    await createGenerationJob(
      {
        uploadedImageId: SAMPLE_IMG_UUID,
        qualityLevel: "SIMPLE",
        userId: "u-1",
        markUploadStageCompleted: true,
      },
      db as never
    );

    const executed: number[] = [];
    registerStageExecutors(buildAllSuccessExecutors(executed));

    const { POST } = await import("@/app/api/internal/worker/execute/route");

    // 1. Unsigned request -> 401 UNAUTHORIZED
    const unsignedResp = await POST(
      new NextRequest("http://localhost:3000/api/internal/worker/execute", {
        method: "POST",
        body: JSON.stringify({ jobId: SAMPLE_JOB_UUID }),
        headers: { "content-type": "application/json" },
      })
    );
    expect(unsignedResp.status).toBe(401);

    // 2. Signed execute request -> 200 COMPLETED + piggybacked account deletion sweep
    const rawBody = JSON.stringify({
      jobId: SAMPLE_JOB_UUID,
      resumeFromStage: 2,
      sweepPendingDeletions: true,
    });
    const ts = String(Date.now());
    const sig = signWorkerPayload(rawBody, ts, WORKER_SECRET);

    const signedResp = await POST(
      new NextRequest("http://localhost:3000/api/internal/worker/execute", {
        method: "POST",
        body: rawBody,
        headers: {
          "content-type": "application/json",
          [WORKER_AUTH_CONSTANTS.TIMESTAMP_HEADER]: ts,
          [WORKER_AUTH_CONSTANTS.SIGNATURE_HEADER]: sig,
        },
      })
    );
    const body = await signedResp.json();
    expect(signedResp.status).toBe(200);
    expect(body.data).toEqual({
      claimed: true,
      jobId: SAMPLE_JOB_UUID,
      status: "COMPLETED",
      currentStage: 9,
    });
    expect(executed).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "PENDING_DELETION" } })
    );
  });

  it("authenticates POST /api/internal/worker/cancel and cancels idempotently", async () => {
    const db = createPipelineMockDb();
    getDbClientMock.mockReturnValue(db);
    await createGenerationJob(
      { uploadedImageId: SAMPLE_IMG_UUID, qualityLevel: "SIMPLE", userId: "u-1", markUploadStageCompleted: true },
      db as never
    );
    const { POST } = await import("@/app/api/internal/worker/cancel/route");
    const url = "http://localhost:3000/api/internal/worker/cancel";
    const call = (rawBody: string, signed: boolean) => {
      const ts = String(Date.now());
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (signed) {
        headers[WORKER_AUTH_CONSTANTS.TIMESTAMP_HEADER] = ts;
        headers[WORKER_AUTH_CONSTANTS.SIGNATURE_HEADER] = signWorkerPayload(rawBody, ts, WORKER_SECRET);
      }
      return POST(new NextRequest(url, { method: "POST", body: rawBody, headers }));
    };
    const raw = JSON.stringify({ action: "cancel", jobId: SAMPLE_JOB_UUID });

    expect((await call(raw, false)).status).toBe(401);
    for (let n = 0; n < 2; n++) {
      const resp = await call(raw, true);
      expect(resp.status).toBe(200);
      expect((await resp.json()).data.status).toBe("CANCELED");
    }
  });});
