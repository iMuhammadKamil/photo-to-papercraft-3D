import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildCubeMesh } from "../helpers/mesh";
import { exportGlb } from "@/server/engine3d/mesh/glb-io";
import type { TriangleMesh } from "@/server/engine3d/mesh/mesh";
import {
  buildKamiStageExecutors,
  type StageExecutorDeps,
} from "@/server/jobs/stage-executors";

// Unit tests are hermetic: provider health recording is best-effort telemetry
// that would otherwise open a real Prisma connection. With an unreachable
// DATABASE_URL the engine start blocks and these tests time out.
vi.mock("@/server/ai/provider-registry", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/server/ai/provider-registry")
  >();
  return { ...actual, recordProviderHealth: vi.fn(async () => undefined) };
});
import type {
  StageExecutionContext,
  StageExecutionOutput,
} from "@/server/jobs/pipeline-runner";
import { StageExecutionFailureError } from "@/server/jobs/pipeline-runner";
import type { StoragePort } from "@/server/storage/storage-service";
import type { JobCheckpointState } from "@/server/jobs/job-service";
import type { GenerationJobView } from "@/server/jobs/job-service";

// ---------------------------------------------------------------------------
// Mock infrastructure
// ---------------------------------------------------------------------------

function createMemoryStorage(): StoragePort & { data: Map<string, { body: Uint8Array; contentType: string }> } {
  const data = new Map<string, { body: Uint8Array; contentType: string }>();
  return {
    data,
    backend: "local" as const,
    async putPrivateObject(input) {
      data.set(input.key, { body: input.body, contentType: input.contentType });
      return { key: input.key, sizeBytes: input.body.byteLength };
    },
    async getPrivateObject(key) {
      const entry = data.get(key);
      if (!entry) throw new Error(`Missing object: ${key}`);
      return { key, ...entry, sizeBytes: entry.body.byteLength };
    },
    async deletePrivateObject(key) {
      data.delete(key);
    },
    async deleteObjectsByPrefix(prefix) {
      let deletedCount = 0;
      for (const key of [...data.keys()]) {
        if (key.startsWith(prefix)) {
          data.delete(key);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
    async getSignedDownloadUrl({ key }) {
      return { url: `https://signed.local/${key}`, expiresAt: new Date(), mode: "local-signed" };
    },
  };
}

type MockDb = Record<string, unknown> & { $transaction: unknown };

function createMockDb(options: { withUser?: boolean } = {}) {
  const calls: Record<string, Array<Record<string, unknown>>> = {
    uploadedImageUpdate: [],
    ledgerCreates: [],
    projectCreates: [],
    modelPartCreates: [],
    partConnectionCreates: [],
    documentCreates: [],
    sheetCreates: [],
    guideCreates: [],
    stepCreates: [],
  };

  const db = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    $executeRaw: vi.fn(async () => 0),
    aiProviderConfig: {
      findMany: vi.fn(async ({ where }: { where: { engineType: string } }) => {
        const rows = [
          {
            id: `cfg-${where.engineType}`,
            engineType: where.engineType,
            providerKey:
              where.engineType === "IMAGE_TO_3D" ? "meshy-v2" : "gemini-2.5-flash",
            displayName: "Test provider",
            isPrimary: true,
            isBackup: false,
            isEnabled: true,
            encryptedApiKey: null,
            lastHealthStatus: null,
            lastHealthCheckedAt: null,
          },
        ];
        if (where.engineType === "VISION") {
          rows.push({
            id: "cfg-VISION-backup",
            engineType: "VISION",
            providerKey: "gemini-backup",
            displayName: "Backup vision",
            isPrimary: false,
            isBackup: true,
            isEnabled: true,
            encryptedApiKey: null,
            lastHealthStatus: null,
            lastHealthCheckedAt: null,
          });
        }
        return rows;
      }),
      update: vi.fn(async () => ({})),
    },
    uploadedImage: {
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.uploadedImageUpdate.push(data);
        return {};
      }),
    },
    providerUsageLedger: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.ledgerCreates.push(data);
        return data;
      }),
    },
    generationJob: {
      findUnique: vi.fn(async () => ({
        id: "job-1",
        userId: options.withUser ? "user-1" : null,
        guestSessionId: options.withUser ? null : "guest-1",
        uploadedImageId: "image-1",
        checkpointJson: null,
        project: null,
      })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
    systemSetting: {
      findMany: vi.fn(async () => [
        { key: "free_user_max_saved_projects", valueJson: 5 },
      ]),
    },
    project: {
      count: vi.fn(async () => 0),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.projectCreates.push(data);
        return { id: "project-1" };
      }),
    },
    generatedModel3D: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        return data;
      }),
    },
    modelPart: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.modelPartCreates.push(data);
        return { id: `part-${calls.modelPartCreates.length}` };
      }),
    },
    partConnection: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.partConnectionCreates.push(data);
        return data;
      }),
    },
    papercraftDocument: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.documentCreates.push(data);
        return { id: "doc-1" };
      }),
    },
    papercraftSheet: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.sheetCreates.push(data);
        return data;
      }),
    },
    assemblyGuide: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.guideCreates.push(data);
        return { id: "guide-1" };
      }),
    },
    assemblyStep: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.stepCreates.push(data);
        return data;
      }),
    },
    monthlyUsageQuota: {
      createMany: vi.fn(async () => ({ count: 1 })),
      updateMany: vi.fn(async () => ({ count: 1 })),
      findUnique: vi.fn(async () => ({ successfulGenerations: 0 })),
    },
    calls,
  } as unknown as MockDb & { calls: typeof calls };

  return db;
}

function makeJob(options: { withUser?: boolean } = {}): GenerationJobView {
  return {
    id: "job-1",
    userId: options.withUser ? "user-1" : null,
    guestSessionId: options.withUser ? null : "guest-1",
    uploadedImageId: "image-1",
    qualityLevel: "STANDARD",
    status: "IN_PROGRESS",
    currentStage: 2,
    isRetryEligible: false,
    retryCount: 0,
    errorCode: null,
    userFacingError: null,
    checkpoint: { stages: {} },
    totalCostUsd: "0",
    startedAt: new Date(),
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    stages: [],
  };
}

function makeCtx(
  job: GenerationJobView,
  stageNumber: 2 | 3 | 4 | 5 | 6 | 7 | 8,
  stageCode: string,
  db: MockDb
): StageExecutionContext {
  return {
    job,
    stageNumber,
    stageCode: stageCode as StageExecutionContext["stageCode"],
    checkpoint: job.checkpoint,
    db: db as unknown as StageExecutionContext["db"],
  };
}

function mergeOutput(
  job: GenerationJobView,
  stageCode: string,
  output: StageExecutionOutput
): void {
  job.checkpoint.stages[stageCode as keyof JobCheckpointState["stages"]] = {
    ...(job.checkpoint.stages[
      stageCode as keyof JobCheckpointState["stages"]
    ] ?? {}),
    ...(output.checkpointData ?? {}),
  };
}

function meshyFetch(glbBytes: Uint8Array): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/image-to-3d") && init?.method === "POST") {
      return new Response(JSON.stringify({ id: "task_1" }), { status: 202 });
    }
    if (url.includes("/tasks/task_")) {
      return new Response(
        JSON.stringify({
          id: "task_1",
          status: "SUCCEEDED",
          progress: 100,
          consumed_credits: 7,
          output: {
            model_urls: { glb: "https://cdn.example/model.glb" },
            face_count: 12,
          },
        }),
        { status: 200 }
      );
    }
    if (url === "https://cdn.example/model.glb") {
      return new Response(Buffer.from(glbBytes), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as unknown as typeof fetch;
}

const VISION_RESULT = {
  analysis: {
    subjectName: "Test Corgi",
    subjectCategory: "ANIMAL" as const,
    summary: "A small friendly dog model.",
    difficulty: "Intermediate" as const,
    estimatedBuildMinutes: 45,
    isEligibleForPapercraft: true,
    palette: ["#E07A38", "#F5EFE6"],
    parts: [
      {
        partCode: "A",
        name: "Body",
        role: "body",
        colorHex: "#E07A38",
        accentColorHex: "#F5EFE6",
        relativeDimensions: { width: 1.2, height: 0.8, depth: 1.4 },
        approximatePosition: { x: 0, y: 0, z: 0 },
      },
    ],
  },
  totalTokens: 500,
};

const LEARNING_RESULT = {
  content: {
    educationalOverview: "The corgi is a herding breed.",
    parts: [
      {
        partCode: "A",
        name: "Body",
        description: "Main torso.",
        functionText: "Supports the dog.",
        materialText: "Fur over bone.",
        connectionsSummary: "All parts attach to it.",
        educationalFacts: "Corgis are short-legged herders.",
      },
    ],
  },
  totalTokens: 300,
};

// ---------------------------------------------------------------------------

describe("Phase 4/5 stage executors (full pipeline with mocked providers)", () => {
  let storage: ReturnType<typeof createMemoryStorage>;
  let glbBytes: Uint8Array;
  let deps: StageExecutorDeps;

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("GEMINI_API_KEY", "env-test-key");
    vi.stubEnv("PRIMARY_3D_API_KEY", "env-3d-key");
    storage = createMemoryStorage();
    const cube: TriangleMesh = buildCubeMesh(2);
    glbBytes = exportGlb([{ name: "cube", mesh: cube, colorLinearRgb: [1, 0.5, 0.2] }]);
    deps = {
      storage,
      fetchImpl: meshyFetch(glbBytes),
      sleep: async () => undefined,
      vision: vi.fn(async () => VISION_RESULT),
      learning: vi.fn(async () => LEARNING_RESULT),
    };

    storage.data.set("private/uploads/guest-1/original.jpg", {
      body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]),
      contentType: "image/jpeg",
    });
  });

  it("runs stages 2→8 in order for a guest job without creating project rows", async () => {
    const executors = buildKamiStageExecutors(deps);
    const db = createMockDb();
    const job = makeJob();
    job.checkpoint.stages.IMAGE_UPLOADING = {
      storageKey: "private/uploads/guest-1/original.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 8,
    };

    // Stage 2 — vision
    const s2 = await executors[2]!(makeCtx(job, 2, "IMAGE_ANALYZING", db));
    mergeOutput(job, "IMAGE_ANALYZING", s2);
    expect(s2.providerUsed).toBe("gemini-2.5-flash");
    expect((s2.checkpointData as { subjectName: string }).subjectName).toBe("Test Corgi");
    expect(db.calls.uploadedImageUpdate[0].suitabilityStatus).toBe("ELIGIBLE");

    // Stage 3 — learning
    const s3 = await executors[3]!(makeCtx(job, 3, "LEARNING_INFO_GENERATING", db));
    mergeOutput(job, "LEARNING_INFO_GENERATING", s3);
    expect((s3.checkpointData as { educationalOverview: string }).educationalOverview).toContain(
      "herding"
    );

    // Stage 4 — image-to-3D
    const s4 = await executors[4]!(makeCtx(job, 4, "MODEL_3D_GENERATING", db));
    mergeOutput(job, "MODEL_3D_GENERATING", s4);
    const s4Data = s4.checkpointData as { glbKey: string; creditsConsumed: number };
    expect(s4Data.glbKey).toBe("private/generated/guest-guest-1/job-1/model.glb");
    expect(s4Data.creditsConsumed).toBe(7);
    expect(storage.data.has(s4Data.glbKey)).toBe(true);
    expect(s4.usage?.unitsConsumed).toBe(7);

    // Stage 5 — geometry
    const s5 = await executors[5]!(makeCtx(job, 5, "GEOMETRY_PROCESSING", db));
    mergeOutput(job, "GEOMETRY_PROCESSING", s5);
    const s5Data = s5.checkpointData as {
      objKey: string;
      stlKey: string;
      partsGlbKey: string;
      polygonCount: number;
      partsCount: number;
      partSummaries: Array<{ partCode: string; name: string }>;
    };
    expect(s5Data.polygonCount).toBe(12);
    expect(s5Data.partsCount).toBeGreaterThanOrEqual(1);
    expect(storage.data.has(s5Data.objKey)).toBe(true);
    expect(storage.data.has(s5Data.stlKey)).toBe(true);
    expect(storage.data.has(s5Data.partsGlbKey)).toBe(true);
    expect(s5Data.partSummaries[0].name).toBe("Body"); // mapped from vision vocabulary

    // Stage 6 — papercraft sheets
    const s6 = await executors[6]!(makeCtx(job, 6, "PAPERCRAFT_SHEETS_GENERATING", db));
    mergeOutput(job, "PAPERCRAFT_SHEETS_GENERATING", s6);
    const s6Data = s6.checkpointData as {
      papercraftPdfKey: string;
      totalSheets: number;
      sheetKeys: Array<{ svgKey: string }>;
      partGlueTabs: Record<string, number>;
    };
    expect(s6Data.totalSheets).toBeGreaterThanOrEqual(1);
    expect(storage.data.has(s6Data.papercraftPdfKey)).toBe(true);
    for (const sheet of s6Data.sheetKeys) {
      expect(storage.data.has(sheet.svgKey)).toBe(true);
    }
    expect(Object.values(s6Data.partGlueTabs).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);

    // Stage 7 — assembly guide
    const s7 = await executors[7]!(makeCtx(job, 7, "ASSEMBLY_GUIDE_GENERATING", db));
    mergeOutput(job, "ASSEMBLY_GUIDE_GENERATING", s7);
    const s7Data = s7.checkpointData as {
      guidePdfKey: string;
      assemblySteps: Array<{ stepNumber: number }>;
    };
    expect(s7Data.assemblySteps.length).toBeGreaterThanOrEqual(2);
    expect(storage.data.has(s7Data.guidePdfKey)).toBe(true);

    // Stage 8 — quality gate (guest: no project persistence)
    const s8 = await executors[8]!(makeCtx(job, 8, "FINAL_QUALITY_CHECKING", db));
    mergeOutput(job, "FINAL_QUALITY_CHECKING", s8);
    expect((s8.checkpointData as { validated: boolean }).validated).toBe(true);
    expect(db.calls.projectCreates).toHaveLength(0);

    // Provider usage ledger captured the paid calls.
    const engineTypes = db.calls.ledgerCreates.map((l) => l.engineType);
    expect(engineTypes).toContain("VISION");
    expect(engineTypes).toContain("LEARNING");
    expect(engineTypes).toContain("IMAGE_TO_3D");
  });

  it("persists the full artifact tree for registered users in stage 8", async () => {
    const executors = buildKamiStageExecutors(deps);
    const db = createMockDb({ withUser: true });
    const job = makeJob({ withUser: true });
    job.checkpoint.stages.IMAGE_UPLOADING = {
      storageKey: "private/uploads/guest-1/original.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 8,
    };

    const run = async (stage: 2 | 3 | 4 | 5 | 6 | 7 | 8, code: string) => {
      const output = await executors[stage]!(
        makeCtx(job, stage, code, db)
      );
      mergeOutput(job, code, output);
      return output;
    };

    await run(2, "IMAGE_ANALYZING");
    await run(3, "LEARNING_INFO_GENERATING");
    await run(4, "MODEL_3D_GENERATING");
    await run(5, "GEOMETRY_PROCESSING");
    await run(6, "PAPERCRAFT_SHEETS_GENERATING");
    await run(7, "ASSEMBLY_GUIDE_GENERATING");
    const s8 = await run(8, "FINAL_QUALITY_CHECKING");

    expect(db.calls.projectCreates).toHaveLength(1);
    const projectData = db.calls.projectCreates[0];
    expect(projectData.title).toBe("Test Corgi");
    expect(projectData.userId).toBe("user-1");

    expect(db.calls.modelPartCreates.length).toBeGreaterThanOrEqual(1);
    expect(db.calls.partConnectionCreates.length).toBeGreaterThanOrEqual(0);
    expect(db.calls.documentCreates).toHaveLength(1);
    expect(db.calls.sheetCreates.length).toBeGreaterThanOrEqual(1);
    expect(db.calls.guideCreates).toHaveLength(1);
    expect(db.calls.stepCreates.length).toBeGreaterThanOrEqual(2);

    const checks = (s8.checkpointData as { checks: { totalStorageBytes: number } }).checks;
    expect(checks.totalStorageBytes).toBeGreaterThan(0);
  });

  it("resumes polling from the checkpointed provider task without re-submitting", async () => {
    const fetchSpy = vi.fn(meshyFetch(glbBytes)) as unknown as typeof fetch;
    const executors = buildKamiStageExecutors({
      storage,
      fetchImpl: fetchSpy,
      sleep: async () => undefined,
    });
    const db = createMockDb();
    const job = makeJob();
    job.checkpoint.stages.IMAGE_UPLOADING = {
      storageKey: "private/uploads/guest-1/original.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 8,
    };
    job.checkpoint.stages.MODEL_3D_GENERATING = {
      providerKey: "meshy-v2",
      providerTaskId: "task_1",
    };

    const output = await executors[4]!(makeCtx(job, 4, "MODEL_3D_GENERATING", db));
    const requests = (fetchSpy as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    const posts = requests.filter(([, init]) => (init as RequestInit)?.method === "POST");
    expect(posts).toHaveLength(0); // no re-submission
    expect((output.checkpointData as { providerTaskId: string }).providerTaskId).toBe("task_1");
  });

  it("rejects ineligible images as a non-retryable 422 with the provider reason", async () => {
    const rejectingVision = vi.fn(async () => ({
      analysis: {
        ...VISION_RESULT.analysis,
        isEligibleForPapercraft: false,
        ineligibilityReason: "The photo is a text document.",
      },
      totalTokens: 50,
    }));
    const executors = buildKamiStageExecutors({ ...deps, vision: rejectingVision });
    const db = createMockDb();
    const job = makeJob();
    job.checkpoint.stages.IMAGE_UPLOADING = {
      storageKey: "private/uploads/guest-1/original.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 8,
    };

    await expect(
      executors[2]!(makeCtx(job, 2, "IMAGE_ANALYZING", db))
    ).rejects.toMatchObject({
      errorCode: "IMAGE_UNSUITABLE",
      forceNonRetryable: true,
      httpStatus: 422,
    } satisfies Partial<StageExecutionFailureError>);
    expect(db.calls.uploadedImageUpdate[0].suitabilityStatus).toBe("REJECTED");
    expect(db.calls.uploadedImageUpdate[0].rejectionReason).toContain("text document");
  });

  it("records failed vision provider attempts in the usage ledger", async () => {
    const { ProviderPermanentError } = await import("@/server/ai/ai-gateway");
    const failingVision = vi.fn(async () => {
      throw new ProviderPermanentError({
        message: "invalid api key",
        httpStatus: 401,
        errorCode: "VISION_PROVIDER_HTTP_401",
      });
    });
    const executors = buildKamiStageExecutors({ ...deps, vision: failingVision });
    const db = createMockDb();
    const job = makeJob();
    job.checkpoint.stages.IMAGE_UPLOADING = {
      storageKey: "private/uploads/guest-1/original.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 8,
    };

    await expect(
      executors[2]!(makeCtx(job, 2, "IMAGE_ANALYZING", db))
    ).rejects.toBeInstanceOf(ProviderPermanentError);

    expect(db.calls.ledgerCreates.length).toBeGreaterThan(0);
    expect(db.calls.ledgerCreates.every((l) => l.succeeded === false)).toBe(true);
  });
});
