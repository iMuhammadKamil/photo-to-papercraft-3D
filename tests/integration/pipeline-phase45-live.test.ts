import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildCubeMesh } from "../helpers/mesh";
import { exportGlb } from "@/server/engine3d/mesh/glb-io";
import { buildKamiStageExecutors } from "@/server/jobs/stage-executors";
import { runGenerationPipeline } from "@/server/jobs/pipeline-runner";
import { createGenerationJob } from "@/server/jobs/job-service";
import { listJobArtifactKeys } from "@/server/engine3d/project-artifact-service";
import { seedDatabase } from "../../prisma/seed";
import type { StoragePort } from "@/server/storage/storage-service";

/**
 * Live PostgreSQL 16 integration for the Phase 4/5 pipeline:
 * providers are mocked (deterministic test doubles — the production code path
 * is real), while the database, transactions, checkpoint bookkeeping and
 * artifact persistence run against live PostgreSQL.
 */

loadEnvConfig(process.cwd());

const prisma = new PrismaClient();

function createMemoryStorage(): StoragePort {
  const data = new Map<string, { body: Uint8Array; contentType: string }>();
  return {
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
    async getSignedDownloadUrl({ key, expiresInSeconds }) {
      const ttl = Math.max(1, expiresInSeconds ?? 60);
      return {
        url: `https://signed.local/${key}`,
        expiresAt: new Date(Date.now() + ttl * 1000),
        mode: "local-signed" as const,
      };
    },
  };
}

describe("Live PostgreSQL 16 — Phase 4/5 generation pipeline", () => {
  const testEmail = `phase45-live-${Date.now()}@kami-test.local`;
  let userId: string;
  let uploadedImageId: string;
  let jobId: string;
  const storageData = new Map<string, { body: Uint8Array; contentType: string }>();
  void storageData;

  beforeAll(async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-not-a-real-key");
    vi.stubEnv("PRIMARY_3D_API_KEY", "test-not-a-real-key");

    await seedDatabase(prisma);

    // Swap the seeded image-to-3D placeholder for a real provider key the
    // executor adapter understands; restore it in afterAll.
    await prisma.aiProviderConfig.updateMany({
      where: { engineType: "IMAGE_TO_3D", providerKey: "primary-image-to-3d" },
      data: { isEnabled: false },
    });
    await prisma.aiProviderConfig.upsert({
      where: {
        engineType_providerKey: { engineType: "IMAGE_TO_3D", providerKey: "meshy-v2" },
      },
      update: { isEnabled: true, isPrimary: true },
      create: {
        engineType: "IMAGE_TO_3D",
        providerKey: "meshy-v2",
        displayName: "Meshy v2 (live test)",
        isPrimary: true,
        isBackup: false,
        isEnabled: true,
      },
    });

    const user = await prisma.user.create({
      data: { email: testEmail, name: "Phase 4/5 Live Test" },
      select: { id: true },
    });
    userId = user.id;

    const storageKey = `private/uploads/${userId}/live-test/original.jpg`;
    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
    storageData.set(storageKey, { body: imageBytes, contentType: "image/jpeg" });

    const image = await prisma.uploadedImage.create({
      data: {
        ownerUserId: userId,
        storageKey,
        originalFileName: "corgi.jpg",
        mimeType: "image/jpeg",
        sizeBytes: imageBytes.byteLength,
        sha256Hash: "a".repeat(64),
      },
      select: { id: true },
    });
    uploadedImageId = image.id;

    const glbBytes = exportGlb([
      { name: "Body", mesh: buildCubeMesh(2), colorLinearRgb: [0.88, 0.48, 0.22] },
    ]);

    // Meshy-compatible provider mock: submit → poll → download.
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/image-to-3d")) {
        return new Response(JSON.stringify({ id: "live-task-1" }), { status: 202 });
      }
      if (url.includes("/tasks/live-task-1")) {
        return new Response(
          JSON.stringify({
            id: "live-task-1",
            status: "SUCCEEDED",
            progress: 100,
            consumed_credits: 9,
            output: {
              model_urls: { glb: "https://cdn.kami-test.local/model.glb" },
              face_count: 12,
            },
          }),
          { status: 200 }
        );
      }
      if (url === "https://cdn.kami-test.local/model.glb") {
        return new Response(Buffer.from(glbBytes), { status: 200 });
      }
      throw new Error(`Unexpected provider fetch: ${url}`);
    }) as typeof fetch;

    const storage = createMemoryStorage();
    // Seed the uploaded image through the storage port.
    await storage.putPrivateObject({
      key: storageKey,
      body: imageBytes,
      contentType: "image/jpeg",
    });

    const job = await createGenerationJob(
      {
        uploadedImageId,
        qualityLevel: "STANDARD",
        userId,
        markUploadStageCompleted: true,
        uploadStageCheckpoint: {
          uploadedImageId,
          storageKey,
          mimeType: "image/jpeg",
          sizeBytes: imageBytes.byteLength,
        },
      },
      prisma
    );
    jobId = job.id;

    const executors = buildKamiStageExecutors({
      db: prisma,
      storage,
      fetchImpl,
      sleep: async () => undefined,
      vision: vi.fn(async () => ({
        analysis: {
          subjectName: "Live Test Corgi",
          subjectCategory: "ANIMAL" as const,
          summary: "A corgi built by the live integration test.",
          difficulty: "Intermediate" as const,
          estimatedBuildMinutes: 45,
          isEligibleForPapercraft: true,
          palette: ["#E07A38"],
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
        totalTokens: 1234,
      })),
      learning: vi.fn(async () => ({
        content: {
          educationalOverview:
            "Live-test educational overview about the corgi subject.",
          parts: [
            {
              partCode: "A",
              name: "Body",
              description: "Torso of the model.",
              functionText: "Core structure.",
              materialText: "Cardstock.",
              connectionsSummary: "Root part.",
              educationalFacts: "Corgis herd cattle.",
            },
          ],
        },
        totalTokens: 567,
      })),
    });

    const result = await runGenerationPipeline({
      jobId,
      executors,
      db: prisma,
    });

    expect(result.claimed).toBe(true);
    expect(result.job.status).toBe("COMPLETED");
  }, 60_000);

  afterAll(async () => {
    // Clean the artifact tree, job tree, image and user; restore seeded rows.
    await prisma.project.deleteMany({ where: { generationJobId: jobId } });
    await prisma.generationJob.deleteMany({ where: { id: jobId } });
    await prisma.uploadedImage.deleteMany({ where: { id: uploadedImageId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.aiProviderConfig.deleteMany({
      where: { engineType: "IMAGE_TO_3D", providerKey: "meshy-v2" },
    });
    await prisma.aiProviderConfig.updateMany({
      where: { engineType: "IMAGE_TO_3D", providerKey: "primary-image-to-3d" },
      data: { isEnabled: true },
    });
    await prisma.$disconnect();
    vi.unstubAllEnvs();
  });

  it("persisted the full artifact tree for the registered user", async () => {
    const project = await prisma.project.findUnique({
      where: { generationJobId: jobId },
      include: {
        model3D: true,
        parts: true,
        partConnections: true,
        papercraftDocument: { include: { sheets: true } },
        assemblyGuide: { include: { steps: true } },
      },
    });

    expect(project).not.toBeNull();
    expect(project!.title).toBe("Live Test Corgi");
    expect(project!.subjectCategory).toBe("ANIMAL");
    expect(project!.totalStorageBytes).toBeGreaterThan(BigInt(0));

    expect(project!.model3D).not.toBeNull();
    expect(project!.model3D!.polygonCount).toBe(12);
    expect(project!.model3D!.partsCount).toBe(1);
    expect(project!.model3D!.isManifoldValidated).toBe(true);
    expect(project!.model3D!.objStorageKey).toBeTruthy();
    expect(project!.model3D!.stlStorageKey).toBeTruthy();

    expect(project!.parts).toHaveLength(1);
    expect(project!.parts[0].partCode).toBe("A");
    expect(project!.parts[0].name).toBe("Body");
    expect(project!.parts[0].educationalFacts).toContain("herd");
    expect(project!.parts[0].glueTabsCount).toBeGreaterThan(0);
    expect(project!.parts[0].stepOrder).toBe(1);

    expect(project!.papercraftDocument).not.toBeNull();
    expect(project!.papercraftDocument!.totalSheets).toBeGreaterThanOrEqual(1);
    expect(project!.papercraftDocument!.sheets.length).toBe(
      project!.papercraftDocument!.totalSheets
    );
    expect(project!.papercraftDocument!.uniformScaleFactor).toBeGreaterThan(0);

    expect(project!.assemblyGuide).not.toBeNull();
    expect(project!.assemblyGuide!.steps.length).toBeGreaterThanOrEqual(2);
    expect(project!.assemblyGuide!.difficulty).toBe("Intermediate");
  });

  it("recorded provider usage ledger rows for all three engines", async () => {
    const ledger = await prisma.providerUsageLedger.findMany({
      where: { jobId },
    });
    const engines = new Set(ledger.map((l) => l.engineType));
    expect(engines.has("VISION")).toBe(true);
    expect(engines.has("LEARNING")).toBe(true);
    expect(engines.has("IMAGE_TO_3D")).toBe(true);
    const visionRow = ledger.find((l) => l.engineType === "VISION");
    expect(visionRow?.unitsConsumed).toBe(1234);
    // The submit attempt (no units) and the completion row (credits charged)
    // both land in the ledger; assert on the completion row.
    const meshyRow = ledger.find(
      (l) => l.engineType === "IMAGE_TO_3D" && l.unitsConsumed != null
    );
    expect(meshyRow?.unitsConsumed).toBe(9);
    expect(meshyRow?.succeeded).toBe(true);
  });

  it("marked the uploaded image eligible and completed every stage", async () => {
    const image = await prisma.uploadedImage.findUnique({
      where: { id: uploadedImageId },
    });
    expect(image?.suitabilityStatus).toBe("ELIGIBLE");

    const stages = await prisma.generationJobStage.findMany({
      where: { jobId },
      orderBy: { stageNumber: "asc" },
    });
    expect(stages).toHaveLength(9);
    for (const stage of stages) {
      expect(stage.status).toBe("COMPLETED");
    }
    expect(stages.find((s) => s.stageNumber === 2)?.providerUsed).toContain("gemini");
    expect(stages.find((s) => s.stageNumber === 4)?.providerUsed).toBe("meshy-v2");

    const job = await prisma.generationJob.findUnique({ where: { id: jobId } });
    expect(job?.status).toBe("COMPLETED");
    expect(job?.currentStage).toBe(9);
    // Monthly quota consumed exactly once for the registered user.
    const quota = await prisma.monthlyUsageQuota.findFirst({
      where: { userId },
    });
    expect(quota?.successfulGenerations).toBe(1);
  });
});

describe("Live PostgreSQL — guest pipeline & artifact downloads", () => {
  const guestTokenHash = `phase45-guest-${Date.now()}`;
  let guestSessionId: string;
  let guestImageId: string;
  let guestJobId: string;
  let guestStorage: ReturnType<typeof createMemoryStorage>;

  beforeAll(async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-not-a-real-key");
    vi.stubEnv("PRIMARY_3D_API_KEY", "test-not-a-real-key");

    await prisma.aiProviderConfig.updateMany({
      where: { engineType: "IMAGE_TO_3D", providerKey: "primary-image-to-3d" },
      data: { isEnabled: false },
    });
    await prisma.aiProviderConfig.upsert({
      where: {
        engineType_providerKey: { engineType: "IMAGE_TO_3D", providerKey: "meshy-v2" },
      },
      update: { isEnabled: true, isPrimary: true },
      create: {
        engineType: "IMAGE_TO_3D",
        providerKey: "meshy-v2",
        displayName: "Meshy v2 (guest live test)",
        isPrimary: true,
        isBackup: false,
        isEnabled: true,
      },
    });

    const guest = await prisma.guestSession.create({
      data: {
        sessionTokenHash: guestTokenHash,
        expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
      },
      select: { id: true },
    });
    guestSessionId = guest.id;

    const storageKey = `private/uploads/guest-${guestSessionId}/live-test/original.jpg`;
    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6]);
    guestStorage = createMemoryStorage();
    await guestStorage.putPrivateObject({
      key: storageKey,
      body: imageBytes,
      contentType: "image/jpeg",
    });

    const image = await prisma.uploadedImage.create({
      data: {
        guestSessionId,
        storageKey,
        originalFileName: "guest-corgi.jpg",
        mimeType: "image/jpeg",
        sizeBytes: imageBytes.byteLength,
        sha256Hash: "b".repeat(64),
      },
      select: { id: true },
    });
    guestImageId = image.id;

    const glbBytes = exportGlb([
      { name: "Body", mesh: buildCubeMesh(2), colorLinearRgb: [0.88, 0.48, 0.22] },
    ]);
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/image-to-3d")) {
        return new Response(JSON.stringify({ id: "guest-task-1" }), { status: 202 });
      }
      if (url.includes("/tasks/guest-task-1")) {
        return new Response(
          JSON.stringify({
            id: "guest-task-1",
            status: "SUCCEEDED",
            progress: 100,
            consumed_credits: 4,
            output: {
              model_urls: { glb: "https://cdn.kami-test.local/guest-model.glb" },
              face_count: 12,
            },
          }),
          { status: 200 }
        );
      }
      if (url === "https://cdn.kami-test.local/guest-model.glb") {
        return new Response(Buffer.from(glbBytes), { status: 200 });
      }
      throw new Error(`Unexpected provider fetch: ${url}`);
    }) as typeof fetch;

    const job = await createGenerationJob(
      {
        uploadedImageId: guestImageId,
        qualityLevel: "SIMPLE",
        guestSessionId,
        markUploadStageCompleted: true,
        uploadStageCheckpoint: {
          uploadedImageId: guestImageId,
          storageKey,
          mimeType: "image/jpeg",
          sizeBytes: imageBytes.byteLength,
        },
      },
      prisma
    );
    guestJobId = job.id;

    const result = await runGenerationPipeline({
      jobId: guestJobId,
      executors: buildKamiStageExecutors({
        db: prisma,
        storage: guestStorage,
        fetchImpl,
        sleep: async () => undefined,
        vision: vi.fn(async () => ({
          analysis: {
            subjectName: "Guest Test Corgi",
            subjectCategory: "ANIMAL" as const,
            summary: "A guest-demo corgi model.",
            difficulty: "Beginner" as const,
            estimatedBuildMinutes: 25,
            isEligibleForPapercraft: true,
            palette: ["#E07A38"],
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
          totalTokens: 99,
        })),
        learning: vi.fn(async () => ({
          content: {
            educationalOverview: "Guest overview.",
            parts: [
              {
                partCode: "A",
                name: "Body",
                description: "Torso.",
                functionText: "Core.",
                materialText: "Cardstock.",
                connectionsSummary: "Root.",
                educationalFacts: "Facts.",
              },
            ],
          },
          totalTokens: 55,
        })),
      }),
      db: prisma,
    });

    expect(result.claimed).toBe(true);
    expect(result.job.status).toBe("COMPLETED");
  }, 60_000);

  afterAll(async () => {
    await prisma.generationJob.deleteMany({ where: { id: guestJobId } });
    await prisma.uploadedImage.deleteMany({ where: { id: guestImageId } });
    await prisma.guestSession.deleteMany({ where: { id: guestSessionId } });
    await prisma.aiProviderConfig.deleteMany({
      where: { engineType: "IMAGE_TO_3D", providerKey: "meshy-v2" },
    });
    await prisma.aiProviderConfig.updateMany({
      where: { engineType: "IMAGE_TO_3D", providerKey: "primary-image-to-3d" },
      data: { isEnabled: true },
    });
    vi.unstubAllEnvs();
  });

  it("completed all 9 stages without persisting a Project (guest demo)", async () => {
    const stages = await prisma.generationJobStage.findMany({
      where: { jobId: guestJobId },
      orderBy: { stageNumber: "asc" },
    });
    expect(stages).toHaveLength(9);
    for (const stage of stages) {
      expect(stage.status).toBe("COMPLETED");
    }
    const project = await prisma.project.findUnique({
      where: { generationJobId: guestJobId },
    });
    expect(project).toBeNull();

    const job = await prisma.generationJob.findUnique({
      where: { id: guestJobId },
    });
    expect(job?.status).toBe("COMPLETED");
    expect(job?.currentStage).toBe(9);
    // Guests never consume the monthly user quota (no rows exist at all:
    // the user test's cleanup cascaded its quota row away).
    const quotaCount = await prisma.monthlyUsageQuota.count();
    expect(quotaCount).toBe(0);
  });

  it("resolves every artifact from the checkpoint with valid, signed downloads", async () => {
    const artifacts = await listJobArtifactKeys(guestJobId, prisma);

    const model3dKeys = [
      artifacts.model3d.glb.key,
      artifacts.model3d.obj?.key,
      artifacts.model3d.stl?.key,
    ].filter((key): key is string => Boolean(key));
    expect(model3dKeys.length).toBe(3);
    for (const key of model3dKeys) {
      const object = await guestStorage.getPrivateObject(key);
      // Single-cube OBJ fixture is ~225 bytes; only guard against empties.
      expect(object.sizeBytes).toBeGreaterThan(100);
      const signed = await guestStorage.getSignedDownloadUrl({
        key,
        expiresInSeconds: 300,
      });
      expect(signed.url).toContain(key);
      expect(signed.expiresAt.getTime()).toBeGreaterThan(Date.now());
    }

    expect(artifacts.papercraft.pdfKey).toBeTruthy();
    const papercraftPdf = await guestStorage.getPrivateObject(
      artifacts.papercraft.pdfKey
    );
    expect(papercraftPdf.sizeBytes).toBeGreaterThan(512);
    expect(new TextDecoder().decode(papercraftPdf.body.slice(0, 5))).toBe("%PDF-");

    expect(artifacts.papercraft.totalSheets).toBeGreaterThanOrEqual(1);
    expect(artifacts.papercraft.sheetPreviews.length).toBe(
      artifacts.papercraft.totalSheets
    );
    for (const sheet of artifacts.papercraft.sheetPreviews) {
      const svg = await guestStorage.getPrivateObject(sheet.svgKey);
      expect(new TextDecoder().decode(svg.body.slice(0, 5))).toContain("<svg");
      expect(svg.sizeBytes).toBeGreaterThan(500);
    }

    expect(artifacts.assemblyGuide).not.toBeNull();
    const guide = await guestStorage.getPrivateObject(
      artifacts.assemblyGuide!.pdfKey
    );
    expect(guide.sizeBytes).toBeGreaterThan(512);
    expect(new TextDecoder().decode(guide.body.slice(0, 5))).toBe("%PDF-");
  });
});
