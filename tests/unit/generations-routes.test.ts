import { Prisma, type GenerationJobStatus, type GenerationStageStatus, type QualityLevel } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/server/auth/tokens";
import { AUTH_CONSTANTS, STORAGE_FULL_MESSAGE } from "@/server/config/constants";
import { resetServerEnvCacheForTests } from "@/server/config/env";
import type { EnqueueGenerationJobPayload, JobQueuePort } from "@/server/jobs/contracts";
import { failJobStage, startJobStage } from "@/server/jobs/job-service";
import { clearRateLimitBucketsForTests } from "@/server/security/rate-limit";
import type { StoragePort } from "@/server/storage/storage-service";

const {
  getDbClientMock,
  createStorageServiceMock,
  createJobQueueDispatcherMock,
} = vi.hoisted(() => ({
  getDbClientMock: vi.fn(),
  createStorageServiceMock: vi.fn(),
  createJobQueueDispatcherMock: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getDbClient: getDbClientMock }));
vi.mock("@/server/storage/storage-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/storage/storage-service")>();
  return {
    ...actual,
    createStorageService: createStorageServiceMock,
  };
});
vi.mock("@/server/jobs/worker-dispatcher", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/jobs/worker-dispatcher")>();
  return {
    ...actual,
    createJobQueueDispatcher: createJobQueueDispatcherMock,
  };
});

const JOB_ID = "33333333-3333-4333-8333-333333333333";
const USER_TOKEN = "valid-user-session-token";
const OTHER_USER_TOKEN = "other-user-session-token";
const GUEST_TOKEN = "valid-guest-session-token";

/** Minimal valid 136-byte PNG header + payload passing magic-byte & MIN_FILE_SIZE_BYTES (128) checks. */
function makeValidPngBytes(totalBytes = 160): Uint8Array {
  const buf = new Uint8Array(totalBytes);
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  buf.set(pngSig, 0);
  return buf;
}

function makeMultipartGenerationRequest(params: {
  fileBytes?: Uint8Array | null;
  fileName?: string;
  mimeType?: string;
  qualityLevel?: string;
  cookies?: Record<string, string>;
}): NextRequest {
  const form = new FormData();
  if (params.qualityLevel !== undefined) {
    form.set("qualityLevel", params.qualityLevel);
  }
  if (params.fileBytes !== null) {
    const bytes = params.fileBytes ?? makeValidPngBytes();
    const file = new File([Buffer.from(bytes)], params.fileName ?? "corgi.png", {
      type: params.mimeType ?? "image/png",
    });
    form.set("image", file);
  }

  const cookieHeader = params.cookies
    ? Object.entries(params.cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join("; ")
    : "";

  return new NextRequest("http://localhost:3000/api/generations", {
    method: "POST",
    body: form,
    headers: cookieHeader ? { cookie: cookieHeader } : {},
  });
}

function createRoutesMockEnv() {
  const storedObjects = new Map<string, Uint8Array>();
  const enqueuedPayloads: EnqueueGenerationJobPayload[] = [];

  const storage: StoragePort = {
    backend: "local",
    putPrivateObject: vi.fn(async ({ key, body }) => {
      storedObjects.set(key, body);
      return { key, sizeBytes: body.byteLength };
    }),
    getPrivateObject: vi.fn(),
    deletePrivateObject: vi.fn(async (key) => {
      storedObjects.delete(key);
    }),
    deleteObjectsByPrefix: vi.fn(async () => ({ deletedCount: 0 })),
    getSignedDownloadUrl: vi.fn(),
  };

  const queue: JobQueuePort = {
    enqueueGeneration: vi.fn(async (payload) => {
      enqueuedPayloads.push(payload);
    }),
    cancelGeneration: vi.fn(async () => true),
  };

  const future = new Date(Date.now() + 3_600_000);
  const state = {
    savedProjectsCount: 0,
    monthlyUsed: 0,
    guestDemoUsed: 0,
    maintenanceMode: false,
    uploadedImages: [] as Array<Record<string, unknown>>,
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
    session: {
      findUnique: vi.fn(async ({ where }: { where: { tokenHash: string } }) => {
        if (where.tokenHash === hashSessionToken(USER_TOKEN)) {
          return {
            id: "sess-u1",
            expiresAt: future,
            user: {
              id: "u-1",
              email: "u1@test.local",
              name: "User 1",
              role: "USER",
              status: "ACTIVE",
              emailVerified: true,
            },
          };
        }
        if (where.tokenHash === hashSessionToken(OTHER_USER_TOKEN)) {
          return {
            id: "sess-u2",
            expiresAt: future,
            user: {
              id: "u-2",
              email: "u2@test.local",
              name: "User 2",
              role: "USER",
              status: "ACTIVE",
              emailVerified: true,
            },
          };
        }
        return null;
      }),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    },
    guestSession: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: { sessionTokenHash?: string; id?: string };
        }) => {
          if (
            where.sessionTokenHash === hashSessionToken(GUEST_TOKEN) ||
            where.id === "g-1"
          ) {
            return {
              id: "g-1",
              demoGenerationsUsed: state.guestDemoUsed,
              expiresAt: future,
            };
          }
          return null;
        }
      ),
      updateMany: vi.fn(
        async ({
          where,
        }: {
          where: { demoGenerationsUsed: { lt: number } };
        }) => {
          if (state.guestDemoUsed < where.demoGenerationsUsed.lt) {
            state.guestDemoUsed += 1;
            return { count: 1 };
          }
          return { count: 0 };
        }
      ),
      delete: vi.fn(async () => ({})),
    },
    systemSetting: {
      findMany: vi.fn(async () =>
        state.maintenanceMode
          ? [{ key: "maintenance_mode", valueJson: true }]
          : []
      ),
    },
    monthlyUsageQuota: {
      findUnique: vi.fn(async () => ({
        successfulGenerations: state.monthlyUsed,
      })),
    },
    project: {
      count: vi.fn(async () => state.savedProjectsCount),
    },
    uploadedImage: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.uploadedImages.push(data);
        return { id: data.id as string };
      }),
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
          id: JOB_ID,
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
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          state.job && state.job.id === where.id ? snapshot() : null
      ),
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
          } else if (v !== undefined) {
            (state.job as Record<string, unknown>)[k] = v;
          }
        }
        return snapshot();
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };

  getDbClientMock.mockReturnValue(db);
  createStorageServiceMock.mockReturnValue(storage);
  createJobQueueDispatcherMock.mockReturnValue(queue);

  return { db, storage, queue, storedObjects, enqueuedPayloads };
}

beforeEach(() => {
  vi.stubEnv(
    "DATABASE_URL",
    "postgresql://kami_user:pw@localhost:5432/kami_studio?schema=public"
  );
  resetServerEnvCacheForTests();
  clearRateLimitBucketsForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetServerEnvCacheForTests();
});

describe("POST /api/generations (Creation, Quotas, File Validation & Stage 1)", () => {
  it("rejects anonymous requests (401), fake image bytes (400), and full 5/5 storage (409 exact §10.3 message)", async () => {
    const { db, storedObjects } = createRoutesMockEnv();
    const { POST } = await import("@/app/api/generations/route");

    // 1. Anonymous caller -> 401
    const anonResp = await POST(
      makeMultipartGenerationRequest({ qualityLevel: "STANDARD" })
    );
    expect(anonResp.status).toBe(401);

    // 2. Spoofed MIME / invalid magic bytes -> 400 without consuming guest demo slot!
    const badBytes = new Uint8Array(200).fill(0x41);
    const badFileResp = await POST(
      makeMultipartGenerationRequest({
        fileBytes: badBytes,
        mimeType: "image/png",
        qualityLevel: "STANDARD",
        cookies: { [AUTH_CONSTANTS.GUEST_SESSION_COOKIE]: GUEST_TOKEN },
      })
    );
    expect(badFileResp.status).toBe(400);
    expect(db.state.guestDemoUsed).toBe(0);
    expect(storedObjects.size).toBe(0);

    // 3. Registered user with 5/5 saved projects -> 409 STORAGE_FULL exact message
    db.state.savedProjectsCount = 5;
    const fullResp = await POST(
      makeMultipartGenerationRequest({
        qualityLevel: "DETAILED",
        cookies: { [AUTH_CONSTANTS.USER_SESSION_COOKIE]: USER_TOKEN },
      })
    );
    const fullBody = await fullResp.json();
    expect(fullResp.status).toBe(409);
    expect(fullBody.error.code).toBe("STORAGE_FULL");
    expect(fullBody.error.message).toBe(STORAGE_FULL_MESSAGE);
    expect(storedObjects.size).toBe(0);
  });

  it("creates a 202 Accepted job with locked qualityLevel, Stage 1 COMPLETED, private upload stored, and Stage 2 enqueued; enforces 1-per-session guest limit", async () => {
    const { storedObjects, enqueuedPayloads } = createRoutesMockEnv();
    const { POST } = await import("@/app/api/generations/route");

    const firstGuestResp = await POST(
      makeMultipartGenerationRequest({
        qualityLevel: "standard",
        cookies: { [AUTH_CONSTANTS.GUEST_SESSION_COOKIE]: GUEST_TOKEN },
      })
    );
    const firstBody = await firstGuestResp.json();

    expect(firstGuestResp.status).toBe(202);
    expect(firstBody.data.job.qualityLevel).toBe("STANDARD");
    expect(firstBody.data.job.currentStage).toBe(2);
    expect(firstBody.data.job.stages[0].status).toBe("COMPLETED");
    expect(storedObjects.size).toBe(1);
    expect(enqueuedPayloads).toHaveLength(1);
    expect(enqueuedPayloads[0]).toMatchObject({
      jobId: JOB_ID,
      qualityLevel: "STANDARD",
      resumeFromStage: 2,
    });

    // Second guest attempt in same session -> 429 QUOTA_EXCEEDED
    const secondGuestResp = await POST(
      makeMultipartGenerationRequest({
        qualityLevel: "SIMPLE",
        cookies: { [AUTH_CONSTANTS.GUEST_SESSION_COOKIE]: GUEST_TOKEN },
      })
    );
    const secondBody = await secondGuestResp.json();
    expect(secondGuestResp.status).toBe(429);
    expect(secondBody.error.code).toBe("QUOTA_EXCEEDED");
  });
});

describe("GET /api/generations/[jobId], SSE /stream & POST /retry", () => {
  it("serves persistent 9-stage status to owner, blocks intruders (403), streams authenticated SSE events, and retries eligible failures from resumeFromStage", async () => {
    const { db, enqueuedPayloads } = createRoutesMockEnv();
    const { POST: createPost } = await import("@/app/api/generations/route");
    const { GET: getJob } = await import("@/app/api/generations/[jobId]/route");
    const { GET: streamJob } = await import(
      "@/app/api/generations/[jobId]/stream/route"
    );
    const { POST: retryPost } = await import(
      "@/app/api/generations/[jobId]/retry/route"
    );

    await createPost(
      makeMultipartGenerationRequest({
        qualityLevel: "DETAILED",
        cookies: { [AUTH_CONSTANTS.USER_SESSION_COOKIE]: USER_TOKEN },
      })
    );

    // 1. Intruder user gets 403 on both status GET and SSE /stream
    const intruderGet = await getJob(
      new NextRequest(`http://localhost:3000/api/generations/${JOB_ID}`, {
        headers: {
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${OTHER_USER_TOKEN}`,
        },
      }),
      { params: { jobId: JOB_ID } }
    );
    expect(intruderGet.status).toBe(403);

    const intruderStream = await streamJob(
      new NextRequest(`http://localhost:3000/api/generations/${JOB_ID}/stream`, {
        headers: {
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${OTHER_USER_TOKEN}`,
        },
      }),
      { params: { jobId: JOB_ID } }
    );
    expect(intruderStream.status).toBe(403);

    // 2. Owner reads persistent 9-stage status across page refreshes
    const ownerGet = await getJob(
      new NextRequest(`http://localhost:3000/api/generations/${JOB_ID}`, {
        headers: {
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${USER_TOKEN}`,
        },
      }),
      { params: { jobId: JOB_ID } }
    );
    const ownerBody = await ownerGet.json();
    expect(ownerGet.status).toBe(200);
    expect(ownerBody.data.job.stages).toHaveLength(9);

    // 3. Simulate transient 503 failure at Stage 2 -> stream emits terminal SSE frame and closes cleanly
    await startJobStage({ jobId: JOB_ID, stageNumber: 2, db: db as never });
    await failJobStage({
      jobId: JOB_ID,
      stageNumber: 2,
      errorCode: "VISION_503",
      userFacingError: "Vision service busy.",
      httpStatus: 503,
      db: db as never,
    });

    const sseResp = await streamJob(
      new NextRequest(`http://localhost:3000/api/generations/${JOB_ID}/stream`, {
        headers: {
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${USER_TOKEN}`,
        },
      }),
      { params: { jobId: JOB_ID } }
    );
    expect(sseResp.status).toBe(200);
    expect(sseResp.headers.get("content-type")).toContain("text/event-stream");
    const sseText = await sseResp.text();
    expect(sseText).toContain("event: progress");
    expect(sseText).toContain("event: complete");
    expect(sseText).toContain('"status":"FAILED"');

    // 4. Retry endpoint resumes from Stage 2 (preserving Stage 1 upload) and re-enqueues
    const retryResp = await retryPost(
      new NextRequest(`http://localhost:3000/api/generations/${JOB_ID}/retry`, {
        method: "POST",
        headers: {
          cookie: `${AUTH_CONSTANTS.USER_SESSION_COOKIE}=${USER_TOKEN}`,
        },
      }),
      { params: { jobId: JOB_ID } }
    );
    const retryBody = await retryResp.json();
    expect(retryResp.status).toBe(202);
    expect(retryBody.data.resumeFromStage).toBe(2);
    expect(retryBody.data.job.retryCount).toBe(1);
    expect(retryBody.data.job.stages[0].status).toBe("COMPLETED");
    expect(enqueuedPayloads).toHaveLength(2);
    expect(enqueuedPayloads[1]).toMatchObject({
      jobId: JOB_ID,
      resumeFromStage: 2,
    });
  });
});
