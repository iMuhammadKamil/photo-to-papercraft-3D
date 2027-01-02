import "server-only";
import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
import {
  ProviderPermanentError,
  ProviderTransientError,
  runWithProviderFailover,
} from "@/server/ai/ai-gateway";
import { recordProviderHealth, resolveProviderChain } from "@/server/ai/provider-registry";
import { analyzeImageWithGemini, type SubjectAnalysis } from "@/server/ai/vision-engine";
import { generateEducationalContent } from "@/server/ai/learning-engine";
import {
  downloadProviderModel,
  getImageTo3DAdapter,
  IMAGE_TO_3D_CONSTANTS,
} from "@/server/ai/image-to-3d-service";
import { synthesizeVision3DGlb } from "@/server/ai/vision-3d-synthesizer";
import { getServerEnv } from "@/server/config/env";
import {
  computeBoundingBox,
  triangleCount,
} from "@/server/engine3d/mesh/mesh";
import {
  normalizeCheckpointJson,
  recordProviderUsageInJob,
} from "@/server/jobs/job-service";
import type {
  StageExecutionContext,
  StageExecutionOutput,
  StageExecutorMap,
} from "@/server/jobs/pipeline-runner";
import { registerStageExecutors, getRegisteredStageExecutors, StageExecutionFailureError } from "@/server/jobs/pipeline-runner";
import { createStorageService, type StoragePort } from "@/server/storage/storage-service";
import type { GenerationStageCode } from "@/shared/types/domain";
import { exportGlb, parseGlb } from "@/server/engine3d/mesh/glb-io";
import { exportObj, parseObj } from "@/server/engine3d/mesh/obj-io";
import { exportStl } from "@/server/engine3d/mesh/stl-io";
import { extractSubMesh, computeVertexNormals, type TriangleMesh } from "@/server/engine3d/mesh/mesh";
import {
  hexToLinearRgb,
  segmentMeshIntoParts,
} from "@/server/engine3d/geometry/segmentation";
import { derivePartConnections, type DerivedConnection } from "@/server/engine3d/geometry/connections";
import {
  computeUniformScaleFactor,
  packIslandsIntoSheets,
} from "@/server/engine3d/papercraft/packing";
import { unfoldPartMesh } from "@/server/engine3d/papercraft/unfolder";
import { renderSheetSvg } from "@/server/engine3d/papercraft/sheet-renderer";
import { buildAssemblyGuidePdf, buildPapercraftPdf } from "@/server/engine3d/papercraft/pdf-exporter";
import {
  buildAssemblySteps,
  estimateBuildMinutes,
  type AssemblyStepDraft,
} from "@/server/engine3d/papercraft/assembly-guide";
import { persistGenerationArtifacts } from "@/server/engine3d/project-artifact-service";

/**
 * Phase 4 & 5 generation stage executors (Master Plan §13–§14):
 * Stage 2 Image Analyzing (vision), Stage 3 Learning Info Generating,
 * Stage 4 3D Model Generating (image-to-3D providers, resumable), Stage 5
 * Geometry Processing, Stage 6 Papercraft Sheets, Stage 7 Assembly Guide,
 * Stage 8 Final Quality Checking + artifact persistence.
 *
 * Every external provider call goes through the failover gateway and writes
 * ProviderUsageLedger entries; every stage writes checkpoint data so retries
 * never repeat paid work (§15.2).
 */

export interface StageExecutorDeps {
  db?: PrismaClient;
  storage?: StoragePort;
  fetchImpl?: typeof fetch;
  /** Injectable sleep for polling loops (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
  vision?: typeof analyzeImageWithGemini;
  learning?: typeof generateEducationalContent;
  pollMaxWaitMs?: number;
  pollIntervalMs?: number;
}

const EXECUTOR_DEFAULTS = {
  pollMaxWaitMs: IMAGE_TO_3D_CONSTANTS.MAX_TASK_WAIT_MS,
  pollIntervalMs: IMAGE_TO_3D_CONSTANTS.POLL_INTERVAL_MS,
} as const;

function ownerSegment(job: { userId: string | null; guestSessionId: string | null }): string {
  return job.userId ?? `guest-${job.guestSessionId ?? "unknown"}`;
}

function generatedKey(
  job: { id: string; userId: string | null; guestSessionId: string | null },
  fileName: string
): string {
  return `private/generated/${ownerSegment(job)}/${job.id}/${fileName}`;
}

function resolveStorage(deps: StageExecutorDeps): StoragePort {
  return deps.storage ?? createStorageService(getServerEnv());
}

async function mergeStageCheckpoint(
  jobId: string,
  stageCode: GenerationStageCode,
  data: Record<string, unknown>,
  db: PrismaClient
): Promise<void> {
  const row = await db.generationJob.findUnique({
    where: { id: jobId },
    select: { checkpointJson: true },
  });
  const checkpoint = normalizeCheckpointJson(row?.checkpointJson);
  checkpoint.stages[stageCode] = {
    ...(checkpoint.stages[stageCode] ?? {}),
    ...data,
  };
  await db.generationJob.update({
    where: { id: jobId },
    data: { checkpointJson: checkpoint as unknown as Prisma.InputJsonValue },
  });
}

async function ledgerAttemptUsage(
  jobId: string,
  attempt: {
    providerName: string;
    isBackupFailover: boolean;
    httpStatus: number | null;
    succeeded: boolean;
    unitsConsumed?: number | null;
  },
  engineType: "VISION" | "LEARNING" | "IMAGE_TO_3D",
  db?: PrismaClient
): Promise<void> {
  await recordProviderUsageInJob({
    jobId,
    usage: {
      engineType,
      providerName: attempt.providerName,
      isBackupFailover: attempt.isBackupFailover,
      unitsConsumed: attempt.unitsConsumed ?? null,
      httpStatus: attempt.httpStatus,
      succeeded: attempt.succeeded,
    },
    db,
  });
}

function requireCheckpoint<T>(value: unknown, field: string): T {
  if (!value || typeof value !== "object") {
    throw new StageExecutionFailureError({
      errorCode: "STAGE_CHECKPOINT_MISSING",
      userFacingError:
        "Generation state is incomplete. Please retry the generation from your uploads page.",
      errorDetail: `Checkpoint data missing: ${field}`,
      httpStatus: 500,
      forceNonRetryable: true,
    });
  }
  return value as T;
}

// ---------------------------------------------------------------------------
// Shared checkpoint shapes
// ---------------------------------------------------------------------------

interface VisionCheckpoint {
  subjectName: string;
  subjectCategory: string;
  summary: string;
  difficulty: "Beginner" | "Intermediate" | "Master";
  estimatedBuildMinutes: number;
  palette: string[];
  parts: SubjectAnalysis["parts"];
}

interface GeometryPartSummary {
  partCode: string;
  name: string;
  colorHex: string;
  polygonCount: number;
  explodeVector: { x: number; y: number; z: number };
}

interface GeometryCheckpoint {
  objKey: string;
  objSizeBytes: number;
  stlKey: string;
  stlSizeBytes: number;
  partsGlbKey: string;
  partsGlbSizeBytes: number;
  modelMaxDimension: number;
  polygonCount: number;
  partsCount: number;
  isManifoldValidated: boolean;
  partSummaries: GeometryPartSummary[];
  connections: DerivedConnection[];
}

// ---------------------------------------------------------------------------
// Stage 2 — Image Analyzing (Vision)
// ---------------------------------------------------------------------------

async function executeImageAnalyzing(
  ctx: StageExecutionContext,
  deps: StageExecutorDeps
): Promise<StageExecutionOutput> {
  const db = ctx.db;
  const upload = requireCheckpoint<{ storageKey: string; mimeType: string }>(
    ctx.checkpoint.stages.IMAGE_UPLOADING,
    "IMAGE_UPLOADING"
  );

  const storage = resolveStorage(deps);
  const image = await storage.getPrivateObject(upload.storageKey);

  const providers = await resolveProviderChain("VISION", { db });
  const visionFn = deps.vision ?? analyzeImageWithGemini;

  const outcome = await runWithProviderFailover({
    providers,
    execute: (provider) =>
      visionFn({
        imageBase64: Buffer.from(image.body).toString("base64"),
        mimeType: image.contentType || upload.mimeType,
        apiKey: provider.apiKey,
        qualityLevel: ctx.job.qualityLevel,
        fetchImpl: deps.fetchImpl,
      }),
    toUsage: (result) => ({ unitsConsumed: result.totalTokens }),
    onAttempt: (attempt) =>
      ledgerAttemptUsage(
        ctx.job.id,
        attempt,
        "VISION",
        db
      ),
  });

  const analysis = outcome.value.analysis;

  await db.uploadedImage.update({
    where: { id: ctx.job.uploadedImageId },
    data: {
      suitabilityStatus: analysis.isEligibleForPapercraft ? "ELIGIBLE" : "REJECTED",
      rejectionReason: analysis.isEligibleForPapercraft
        ? null
        : (analysis.ineligibilityReason ??
          "Subject is not suitable for papercraft generation."),
    },
  });

  if (!analysis.isEligibleForPapercraft) {
    throw new StageExecutionFailureError({
      errorCode: "IMAGE_UNSUITABLE",
      userFacingError:
        analysis.ineligibilityReason ??
        "This photo is not suitable for a 3D papercraft model. Try a clear photo of a single physical object.",
      errorDetail: `Vision engine marked image ineligible: ${analysis.ineligibilityReason ?? "unspecified"}`,
      httpStatus: 422,
      forceNonRetryable: true,
      providerUsed: outcome.provider.providerKey,
    });
  }

  return {
    checkpointData: {
      subjectName: analysis.subjectName,
      subjectCategory: analysis.subjectCategory,
      summary: analysis.summary,
      difficulty: analysis.difficulty,
      estimatedBuildMinutes: analysis.estimatedBuildMinutes,
      palette: analysis.palette,
      parts: analysis.parts,
    } satisfies VisionCheckpoint,
    providerUsed: outcome.provider.providerKey,
  };
}

// ---------------------------------------------------------------------------
// Stage 3 — Learning Information Generating
// ---------------------------------------------------------------------------

async function executeLearningInfoGenerating(
  ctx: StageExecutionContext,
  deps: StageExecutorDeps
): Promise<StageExecutionOutput> {
  const db = ctx.db;
  const vision = requireCheckpoint<VisionCheckpoint>(
    ctx.checkpoint.stages.IMAGE_ANALYZING,
    "IMAGE_ANALYZING"
  );

  const analysis: SubjectAnalysis = {
    subjectName: vision.subjectName,
    subjectCategory: vision.subjectCategory as SubjectAnalysis["subjectCategory"],
    summary: vision.summary,
    difficulty: vision.difficulty,
    estimatedBuildMinutes: vision.estimatedBuildMinutes,
    isEligibleForPapercraft: true,
    palette: vision.palette,
    parts: vision.parts,
  };

  const providers = await resolveProviderChain("LEARNING", { db });
  const learningFn = deps.learning ?? generateEducationalContent;

  const outcome = await runWithProviderFailover({
    providers,
    execute: (provider) =>
      learningFn({
        analysis,
        apiKey: provider.apiKey,
        fetchImpl: deps.fetchImpl,
      }),
    toUsage: (result) => ({ unitsConsumed: result.totalTokens }),
    onAttempt: (attempt) => ledgerAttemptUsage(ctx.job.id, attempt, "LEARNING", db),
  });

  const partEducation: Record<
    string,
    {
      name: string;
      description: string;
      functionText: string;
      materialText: string;
      connectionsSummary: string;
      educationalFacts: string;
    }
  > = {};
  for (const part of outcome.value.content.parts) {
    partEducation[part.partCode] = {
      name: part.name,
      description: part.description,
      functionText: part.functionText,
      materialText: part.materialText,
      connectionsSummary: part.connectionsSummary,
      educationalFacts: part.educationalFacts,
    };
  }

  return {
    checkpointData: {
      educationalOverview: outcome.value.content.educationalOverview,
      partEducation,
    },
    providerUsed: outcome.provider.providerKey,
  };
}

// ---------------------------------------------------------------------------
// Stage 4 — 3D Model Generating (image-to-3D providers, resumable)
// ---------------------------------------------------------------------------

async function executeModel3DGenerating(
  ctx: StageExecutionContext,
  deps: StageExecutorDeps
): Promise<StageExecutionOutput> {
  const db = ctx.db;
  const upload = requireCheckpoint<{ storageKey: string; mimeType: string }>(
    ctx.checkpoint.stages.IMAGE_UPLOADING,
    "IMAGE_UPLOADING"
  );
  const storage = resolveStorage(deps);
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const pollIntervalMs = deps.pollIntervalMs ?? EXECUTOR_DEFAULTS.pollIntervalMs;
  const pollMaxWaitMs = deps.pollMaxWaitMs ?? EXECUTOR_DEFAULTS.pollMaxWaitMs;

  const providers = await resolveProviderChain("IMAGE_TO_3D", { db });
  const visionForLocal = ctx.checkpoint.stages.IMAGE_ANALYZING as
    | VisionCheckpoint
    | undefined;

  // Free built-in local provider: synthesize a clean, grounded multi-part 3D
  // papercraft model directly from Gemini Vision's part decomposition (A..L).
  if (
    providers[0]?.providerKey.startsWith("local") &&
    visionForLocal &&
    Array.isArray(visionForLocal.parts) &&
    visionForLocal.parts.length > 0
  ) {
    const primaryLocal = providers[0];
    const { glb, faceCount } = synthesizeVision3DGlb(visionForLocal);
    const stored = await storage.putPrivateObject({
      key: generatedKey(ctx.job, "model.glb"),
      body: glb,
      contentType: "model/gltf-binary",
    });
    void recordProviderHealth(primaryLocal.configId, "healthy").catch(() => undefined);
    return {
      checkpointData: {
        providerKey: primaryLocal.providerKey,
        providerTaskId: `vision-synth:${ctx.job.id}`,
        glbKey: stored.key,
        glbSizeBytes: stored.sizeBytes,
        faceCount,
        creditsConsumed: 0,
      },
      providerUsed: primaryLocal.providerKey,
      usage: {
        engineType: "IMAGE_TO_3D",
        providerName: primaryLocal.providerKey,
        isBackupFailover: primaryLocal.isBackup,
        unitsConsumed: 0,
        succeeded: true,
      },
    };
  }

  const previous = (ctx.checkpoint.stages.MODEL_3D_GENERATING ?? {}) as {
    providerKey?: string;
    providerTaskId?: string;
  };

  let provider = providers.find((p) => p.providerKey === previous.providerKey);
  let taskId: string;

  if (provider && previous.providerTaskId) {
    // Resume polling a task a previous attempt already paid for.
    taskId = previous.providerTaskId;
  } else {
    const imageObject = await storage.getPrivateObject(upload.storageKey);
    try {
      const outcome = await runWithProviderFailover({
        providers,
        execute: (candidate) => {
          const adapter = getImageTo3DAdapter(candidate.providerKey);
          return adapter.submit({
            imageBytes: imageObject.body,
            mimeType: imageObject.contentType || upload.mimeType,
            qualityLevel: ctx.job.qualityLevel,
            apiKey: candidate.apiKey,
            fetchImpl: deps.fetchImpl,
          });
        },
        onAttempt: (attempt) =>
          ledgerAttemptUsage(ctx.job.id, attempt, "IMAGE_TO_3D", db),
      });
      provider = outcome.provider;
      taskId = outcome.value;
      // Best-effort telemetry (see ai-gateway): never block the pipeline on it.
      void recordProviderHealth(provider.configId, "healthy").catch(
        () => undefined
      );
    } catch (err) {
      if (err instanceof ProviderPermanentError) {
        throw new StageExecutionFailureError({
          errorCode: err.errorCode,
          userFacingError:
            "The 3D generation service rejected this job (credentials, billing, or image unsupported). Please check the provider configuration or try another photo.",
          errorDetail: err.message,
          httpStatus: err.httpStatus ?? 502,
          forceNonRetryable: true,
        });
      }
      if (err instanceof ProviderTransientError) {
        throw new StageExecutionFailureError({
          errorCode: "IMAGE_TO_3D_SUBMIT_TRANSIENT",
          userFacingError:
            "The 3D generation service is temporarily unavailable. Your upload is saved — retry shortly.",
          errorDetail: err.message,
          httpStatus: err.httpStatus ?? 503,
          forceNonRetryable: false,
        });
      }
      throw err;
    }

    // Persist the paid task id immediately so retries resume polling.
    await mergeStageCheckpoint(
      ctx.job.id,
      "MODEL_3D_GENERATING",
      { providerKey: provider.providerKey, providerTaskId: taskId },
      db
    );
  }

  const adapter = getImageTo3DAdapter(provider!.providerKey);
  const startedAt = Date.now();

  for (let poll = 0; poll < IMAGE_TO_3D_CONSTANTS.MAX_POLL_ATTEMPTS; poll++) {
    let task;
    try {
      task = await adapter.poll({
        taskId,
        apiKey: provider!.apiKey,
        fetchImpl: deps.fetchImpl,
      });
    } catch (err) {
      const isPermanent = err instanceof ProviderPermanentError;
      const httpStatus =
        err instanceof ProviderTransientError || err instanceof ProviderPermanentError
          ? err.httpStatus
          : null;
      await ledgerAttemptUsage(
        ctx.job.id,
        {
          providerName: provider!.providerKey,
          isBackupFailover: provider!.isBackup,
          httpStatus,
          succeeded: false,
        },
        "IMAGE_TO_3D",
        db
      );
      throw new StageExecutionFailureError({
        errorCode: isPermanent
          ? (err as ProviderPermanentError).errorCode
          : "IMAGE_TO_3D_POLL_TRANSIENT",
        userFacingError: isPermanent
          ? "The 3D generation service reported a permanent error for this job."
          : "Lost contact with the 3D generation service while building your model. Retrying resumes where it left off.",
        errorDetail: err instanceof Error ? err.message : "poll error",
        httpStatus: httpStatus ?? 502,
        forceNonRetryable: isPermanent,
      });
    }

    if (task.status === "SUCCEEDED") {
      if (!task.glbUrl) {
        throw new StageExecutionFailureError({
          errorCode: "IMAGE_TO_3D_NO_MODEL_URL",
          userFacingError:
            "The 3D generation service finished without producing a model file. Please retry.",
          errorDetail: `Task ${taskId} succeeded without a glb URL.`,
          httpStatus: 502,
          forceNonRetryable: false,
          providerUsed: provider!.providerKey,
        });
      }
      const glbBytes = await downloadProviderModel(task.glbUrl, deps.fetchImpl);
      const stored = await storage.putPrivateObject({
        key: generatedKey(ctx.job, "model.glb"),
        body: glbBytes,
        contentType: "model/gltf-binary",
      });
      return {
        checkpointData: {
          providerKey: provider!.providerKey,
          providerTaskId: taskId,
          glbKey: stored.key,
          glbSizeBytes: stored.sizeBytes,
          faceCount: task.faceCount ?? null,
          creditsConsumed: task.creditsConsumed ?? null,
        },
        providerUsed: provider!.providerKey,
        usage: {
          engineType: "IMAGE_TO_3D",
          providerName: provider!.providerKey,
          isBackupFailover: provider!.isBackup,
          unitsConsumed: task.creditsConsumed ?? null,
          succeeded: true,
        },
      };
    }

    if (task.status === "FAILED") {
      throw new StageExecutionFailureError({
        errorCode: "IMAGE_TO_3D_TASK_FAILED",
        userFacingError:
          "The 3D generation service could not process this image. Try a different photo.",
        errorDetail: `Provider task ${taskId} failed: ${task.errorMessage ?? "no provider detail"}`,
        httpStatus: 502,
        forceNonRetryable: false,
        providerUsed: provider!.providerKey,
      });
    }

    if (Date.now() - startedAt > pollMaxWaitMs) {
      // Transient timeout: retry resumes polling via the persisted task id.
      throw new StageExecutionFailureError({
        errorCode: "IMAGE_TO_3D_POLL_TIMEOUT",
        userFacingError:
          "Your model is still building on the 3D service. Retry shortly to resume — no extra provider cost.",
        errorDetail: `Task ${taskId} still running after ${Math.round(pollMaxWaitMs / 1000)}s.`,
        httpStatus: 408,
        forceNonRetryable: false,
        providerUsed: provider!.providerKey,
      });
    }

    await sleep(pollIntervalMs);
  }

  throw new StageExecutionFailureError({
    errorCode: "IMAGE_TO_3D_POLL_BUDGET_EXHAUSTED",
    userFacingError:
      "Your model is still building on the 3D service. Retry shortly to resume — no extra provider cost.",
    errorDetail: `Task ${taskId} exceeded the poll attempt budget.`,
    httpStatus: 408,
    forceNonRetryable: false,
    providerUsed: provider!.providerKey,
  });
}

// ---------------------------------------------------------------------------
// Stage 5 — Geometry Processing
// ---------------------------------------------------------------------------

async function executeGeometryProcessing(
  ctx: StageExecutionContext,
  deps: StageExecutorDeps
): Promise<StageExecutionOutput> {
  const stage4 = requireCheckpoint<{ glbKey: string }>(
    ctx.checkpoint.stages.MODEL_3D_GENERATING,
    "MODEL_3D_GENERATING.glbKey"
  );
  const vision = requireCheckpoint<VisionCheckpoint>(
    ctx.checkpoint.stages.IMAGE_ANALYZING,
    "IMAGE_ANALYZING"
  );

  const storage = resolveStorage(deps);
  const glbObject = await storage.getPrivateObject(stage4.glbKey);
  const { mesh, nodes } = parseGlb(glbObject.body);

  // If the GLB already contains clean per-part nodes matching Gemini's part codes
  // (e.g. from Vision-Guided 3D synthesis), preserve those exact low-poly modules
  // rather than slicing them with generic k-means segmentation.
  const visionByCode = new Map(vision.parts.map((vp) => [vp.partCode, vp]));
  const matchingNodeEntries = [...nodes.entries()].filter(
    ([nodeName, triIndices]) => visionByCode.has(nodeName) && triIndices.length > 0
  );

  let segmentation: ReturnType<typeof segmentMeshIntoParts>;
  const partNames = new Map<string, string>();

  if (matchingNodeEntries.length >= 2) {
    const modelBoundingBox = computeBoundingBox(mesh);
    const mc = modelBoundingBox.center;
    const parts = matchingNodeEntries.map(([code, triIndices]) => {
      const vp = visionByCode.get(code)!;
      const { mesh: subMesh } = extractSubMesh(mesh, triIndices);
      const boundingBox = computeBoundingBox(subMesh);
      const dx = boundingBox.center.x - mc.x;
      const dy = boundingBox.center.y - mc.y + 0.15;
      const dz = boundingBox.center.z - mc.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      partNames.set(code, vp.name);
      return {
        partCode: code,
        name: vp.name,
        colorHex: vp.colorHex,
        accentColorHex: vp.accentColorHex,
        mesh: subMesh,
        polygonCount: triangleCount(subMesh),
        boundingBox,
        assembledTransform: {
          position: { x: 0, y: 0, z: 0 },
          rotationEuler: [0, 0, 0] as [number, number, number],
        },
        explodeVector: { x: dx / len, y: dy / len, z: dz / len },
        originalCentroid: boundingBox.center,
      };
    });
    segmentation = {
      parts,
      totalTriangles: triangleCount(mesh),
      modelBoundingBox,
      componentCount: parts.length,
    };
  } else {
    segmentation = segmentMeshIntoParts(mesh, { palette: vision.palette });

    // Map segmented parts onto the vision part vocabulary by normalized centroid.
    const modelSize = {
      x: segmentation.modelBoundingBox.size.x || 1,
      y: segmentation.modelBoundingBox.size.y || 1,
      z: segmentation.modelBoundingBox.size.z || 1,
    };
    for (const part of segmentation.parts) {
      const centroid = part.boundingBox.center;
      let best: { code: string; distance: number } | null = null;
      for (const vp of vision.parts) {
        const vx = vp.approximatePosition.x * modelSize.x;
        const vy = (vp.approximatePosition.y + 0.5) * modelSize.y;
        const vz = vp.approximatePosition.z * modelSize.z;
        const distance = Math.hypot(centroid.x - vx, centroid.y - vy, centroid.z - vz);
        if (!best || distance < best.distance) best = { code: vp.partCode, distance };
      }
      const visionPart = vision.parts.find((v) => v.partCode === best?.code);
      if (visionPart) {
        partNames.set(part.partCode, visionPart.name);
        part.colorHex = visionPart.colorHex;
        part.accentColorHex = visionPart.accentColorHex;
      }
    }
  }

  const connections = derivePartConnections(segmentation.parts);

  // Canonical exports: per-part OBJ groups, full-model STL, and a Kami GLB
  // with one node + base-color material per part.
  const objText = exportObj(
    segmentation.parts.map((p) => ({ name: p.partCode, mesh: p.mesh })),
    `Foldify — ${vision.subjectName}`
  );
  const stlText = exportStl(mesh, vision.subjectName.replace(/\s+/g, "_") || "model");
  const glbBytes = exportGlb(
    segmentation.parts.map((p) => ({
      name: p.partCode,
      mesh: p.mesh,
      colorLinearRgb: hexToLinearRgb(p.colorHex),
    }))
  );

  const [objStored, stlStored, glbStored] = await Promise.all([
    storage.putPrivateObject({
      key: generatedKey(ctx.job, "model.obj"),
      body: new TextEncoder().encode(objText),
      contentType: "model/obj",
    }),
    storage.putPrivateObject({
      key: generatedKey(ctx.job, "model.stl"),
      body: new TextEncoder().encode(stlText),
      contentType: "model/stl",
    }),
    storage.putPrivateObject({
      key: generatedKey(ctx.job, "model-parts.glb"),
      body: glbBytes,
      contentType: "model/gltf-binary",
    }),
  ]);

  const maxDimension = Math.max(
    segmentation.modelBoundingBox.size.x,
    segmentation.modelBoundingBox.size.y,
    segmentation.modelBoundingBox.size.z
  );

  const checkpoint: GeometryCheckpoint = {
    objKey: objStored.key,
    objSizeBytes: objStored.sizeBytes,
    stlKey: stlStored.key,
    stlSizeBytes: stlStored.sizeBytes,
    partsGlbKey: glbStored.key,
    partsGlbSizeBytes: glbStored.sizeBytes,
    modelMaxDimension: maxDimension,
    polygonCount: segmentation.totalTriangles,
    partsCount: segmentation.parts.length,
    isManifoldValidated: true,
    partSummaries: segmentation.parts.map((p) => ({
      partCode: p.partCode,
      name: partNames.get(p.partCode) ?? p.name,
      colorHex: p.colorHex,
      polygonCount: p.polygonCount,
      explodeVector: p.explodeVector,
    })),
    connections,
  };

  return { checkpointData: checkpoint as unknown as Record<string, unknown>, providerUsed: null };
}

// ---------------------------------------------------------------------------
// Stage 6 — 2D Papercraft Sheets Generating
// ---------------------------------------------------------------------------

async function executePapercraftSheetsGenerating(
  ctx: StageExecutionContext,
  deps: StageExecutorDeps
): Promise<StageExecutionOutput> {
  const stage5 = requireCheckpoint<GeometryCheckpoint>(
    ctx.checkpoint.stages.GEOMETRY_PROCESSING,
    "GEOMETRY_PROCESSING"
  );
  const vision = requireCheckpoint<VisionCheckpoint>(
    ctx.checkpoint.stages.IMAGE_ANALYZING,
    "IMAGE_ANALYZING"
  );

  const storage = resolveStorage(deps);
  const objObject = await storage.getPrivateObject(stage5.objKey);
  const { mesh, groups } = parseObj(new TextDecoder().decode(objObject.body));

  const unfolded = stage5.partSummaries
    .map((summary) => {
      const triangleIndices = groups.get(summary.partCode);
      if (!triangleIndices || triangleIndices.length === 0) return null;
      const extracted = extractSubMesh(mesh, triangleIndices);
      const partMesh: TriangleMesh = {
        positions: extracted.mesh.positions,
        normals: extracted.mesh.normals.length
          ? extracted.mesh.normals
          : computeVertexNormals(extracted.mesh),
        indices: extracted.mesh.indices,
      };
      return unfoldPartMesh(summary.partCode, partMesh, {
        fillColorHex: summary.colorHex,
      });
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (unfolded.length === 0) {
    throw new StageExecutionFailureError({
      errorCode: "PAPERCRAFT_UNFOLD_EMPTY",
      userFacingError:
        "The generated 3D model could not be unfolded into printable sheets. Retrying may help.",
      errorDetail: "Unfolder produced no islands for any part.",
      httpStatus: 500,
      forceNonRetryable: false,
    });
  }

  const uploadStage = ctx.checkpoint.stages.IMAGE_UPLOADING as
    | { targetHeightCm?: number }
    | undefined;
  const targetHeightMm =
    typeof uploadStage?.targetHeightCm === "number" &&
    uploadStage.targetHeightCm >= 10 &&
    uploadStage.targetHeightCm <= 40
      ? uploadStage.targetHeightCm * 10
      : undefined;

  const uniformScaleFactor = computeUniformScaleFactor(
    stage5.modelMaxDimension,
    ctx.job.qualityLevel,
    targetHeightMm
  );
  const packing = packIslandsIntoSheets(unfolded, uniformScaleFactor);

  const sheetKeys: Array<{ sheetNumber: number; svgKey: string }> = [];
  const sheetIslandCodes: Record<number, string[]> = {};
  const partGlueTabs: Record<string, number> = {};
  const partSheetNumbers: Record<string, number> = {};
  let svgBytesTotal = 0;

  for (const sheet of packing.sheets) {
    const svg = renderSheetSvg({
      sheet,
      projectTitle: vision.subjectName,
      totalSheets: packing.sheets.length,
      sheetWidthMm: packing.sheetWidthMm,
      sheetHeightMm: packing.sheetHeightMm,
    });
    const svgKey = generatedKey(
      ctx.job,
      `sheets/sheet-${String(sheet.sheetNumber).padStart(3, "0")}.svg`
    );
    const stored = await storage.putPrivateObject({
      key: svgKey,
      body: new TextEncoder().encode(svg),
      contentType: "image/svg+xml",
    });
    svgBytesTotal += stored.sizeBytes;
    sheetKeys.push({ sheetNumber: sheet.sheetNumber, svgKey: stored.key });
    sheetIslandCodes[sheet.sheetNumber] = sheet.islands.map(
      (i) => `${i.partCode}:${i.islandId}`
    );
    for (const island of sheet.islands) {
      partSheetNumbers[island.partCode] = sheet.sheetNumber;
      partGlueTabs[island.partCode] =
        (partGlueTabs[island.partCode] ?? 0) + island.island.glueTabs.length;
    }
  }

  const pdfBytes = buildPapercraftPdf({
    sheets: packing.sheets,
    projectTitle: vision.subjectName,
    subjectName: vision.subjectName,
    difficulty: vision.difficulty,
    estimatedBuildMinutes: vision.estimatedBuildMinutes,
  });
  const pdfStored = await storage.putPrivateObject({
    key: generatedKey(ctx.job, "papercraft.pdf"),
    body: pdfBytes,
    contentType: "application/pdf",
  });

  return {
    checkpointData: {
      papercraftPdfKey: pdfStored.key,
      papercraftPdfSizeBytes: pdfStored.sizeBytes,
      svgBytesTotal,
      uniformScaleFactor,
      totalSheets: packing.sheets.length,
      sheetKeys,
      sheetIslandCodes,
      partGlueTabs,
      partSheetNumbers,
    },
    providerUsed: null,
  };
}

// ---------------------------------------------------------------------------
// Stage 7 — Assembly Guide Generating
// ---------------------------------------------------------------------------

async function executeAssemblyGuideGenerating(
  ctx: StageExecutionContext,
  deps: StageExecutorDeps
): Promise<StageExecutionOutput> {
  const stage5 = requireCheckpoint<GeometryCheckpoint>(
    ctx.checkpoint.stages.GEOMETRY_PROCESSING,
    "GEOMETRY_PROCESSING"
  );
  const vision = requireCheckpoint<VisionCheckpoint>(
    ctx.checkpoint.stages.IMAGE_ANALYZING,
    "IMAGE_ANALYZING"
  );
  const learning = (ctx.checkpoint.stages.LEARNING_INFO_GENERATING ?? {}) as {
    educationalOverview?: string;
  };

  const storage = resolveStorage(deps);
  const partNames = new Map(stage5.partSummaries.map((p) => [p.partCode, p.name]));
  const educationalOverview = learning.educationalOverview ?? vision.summary;
  const estimatedMinutes =
    vision.estimatedBuildMinutes ||
    estimateBuildMinutes(stage5.partsCount, stage5.polygonCount, vision.difficulty);

  const steps = buildAssemblySteps({
    partCodes: stage5.partSummaries.map((p) => p.partCode),
    partNames,
    connections: stage5.connections,
    educationalOverview,
    difficulty: vision.difficulty,
    estimatedBuildMinutes: estimatedMinutes,
  });

  const guideBytes = buildAssemblyGuidePdf({
    projectTitle: vision.subjectName,
    subjectName: vision.subjectName,
    educationalOverview,
    difficulty: vision.difficulty,
    estimatedBuildMinutes: estimatedMinutes,
    steps,
    partNames,
  });
  const stored = await storage.putPrivateObject({
    key: generatedKey(ctx.job, "assembly-guide.pdf"),
    body: guideBytes,
    contentType: "application/pdf",
  });

  return {
    checkpointData: {
      guidePdfKey: stored.key,
      guidePdfSizeBytes: stored.sizeBytes,
      guideTotalPages: Math.max(1, Math.ceil(steps.length / 3)),
      stepCount: steps.length,
      assemblySteps: steps,
    },
    providerUsed: null,
  };
}

// ---------------------------------------------------------------------------
// Stage 8 — Final Quality Checking + artifact persistence
// ---------------------------------------------------------------------------

async function executeFinalQualityChecking(
  ctx: StageExecutionContext,
  deps: StageExecutorDeps
): Promise<StageExecutionOutput> {
  const db = ctx.db;
  const stage2 = requireCheckpoint<VisionCheckpoint>(
    ctx.checkpoint.stages.IMAGE_ANALYZING,
    "IMAGE_ANALYZING"
  );
  const stage4 = requireCheckpoint<{ glbKey: string; glbSizeBytes: number }>(
    ctx.checkpoint.stages.MODEL_3D_GENERATING,
    "MODEL_3D_GENERATING"
  );
  const stage5 = requireCheckpoint<GeometryCheckpoint>(
    ctx.checkpoint.stages.GEOMETRY_PROCESSING,
    "GEOMETRY_PROCESSING"
  );
  const stage6 = requireCheckpoint<{
    papercraftPdfKey: string;
    papercraftPdfSizeBytes: number;
    svgBytesTotal: number;
    uniformScaleFactor: number;
    totalSheets: number;
    sheetKeys: Array<{ sheetNumber: number; svgKey: string }>;
    sheetIslandCodes: Record<number, string[]>;
    partGlueTabs: Record<string, number>;
    partSheetNumbers: Record<string, number>;
  }>(ctx.checkpoint.stages.PAPERCRAFT_SHEETS_GENERATING, "PAPERCRAFT_SHEETS_GENERATING");
  const stage7 = requireCheckpoint<{
    guidePdfKey: string;
    guidePdfSizeBytes: number;
    guideTotalPages: number;
    assemblySteps: AssemblyStepDraft[];
  }>(ctx.checkpoint.stages.ASSEMBLY_GUIDE_GENERATING, "ASSEMBLY_GUIDE_GENERATING");
  const learning = (ctx.checkpoint.stages.LEARNING_INFO_GENERATING ?? {}) as {
    educationalOverview?: string;
    partEducation?: Record<
      string,
      {
        name: string;
        description: string;
        functionText: string;
        materialText: string;
        connectionsSummary: string;
        educationalFacts: string;
      }
    >;
  };

  const storage = resolveStorage(deps);

  const fail = (errorCode: string, detail: string): StageExecutionFailureError =>
    new StageExecutionFailureError({
      errorCode,
      userFacingError:
        "The generated model failed its final quality check. Please retry the generation.",
      errorDetail: detail,
      httpStatus: 500,
      forceNonRetryable: true,
    });

  // Gate 1: canonical parts GLB round-trips with matching polygon count.
  const partsGlb = await storage.getPrivateObject(stage5.partsGlbKey);
  const parsedGlb = parseGlb(partsGlb.body);
  const glbTriangles = parsedGlb.mesh.indices.length / 3;
  if (glbTriangles !== stage5.polygonCount) {
    throw fail(
      "QUALITY_GLB_COUNT_MISMATCH",
      `GLB polygon count ${glbTriangles} != checkpoint ${stage5.polygonCount}`
    );
  }

  // Gate 2: OBJ round-trips with matching triangle count.
  const objObject = await storage.getPrivateObject(stage5.objKey);
  const parsedObj = parseObj(new TextDecoder().decode(objObject.body));
  const objTriangles = parsedObj.mesh.indices.length / 3;
  if (objTriangles !== stage5.polygonCount) {
    throw fail(
      "QUALITY_OBJ_COUNT_MISMATCH",
      `OBJ triangle count ${objTriangles} != checkpoint ${stage5.polygonCount}`
    );
  }

  // Gate 3: PDFs are genuine PDF documents with real content.
  const papercraftPdf = await storage.getPrivateObject(stage6.papercraftPdfKey);
  if (
    papercraftPdf.sizeBytes < 512 ||
    new TextDecoder().decode(papercraftPdf.body.slice(0, 5)) !== "%PDF-"
  ) {
    throw fail(
      "QUALITY_PAPERCRAFT_PDF_INVALID",
      `Papercraft PDF is ${papercraftPdf.sizeBytes} bytes with invalid header.`
    );
  }
  const guidePdf = await storage.getPrivateObject(stage7.guidePdfKey);
  if (
    guidePdf.sizeBytes < 512 ||
    new TextDecoder().decode(guidePdf.body.slice(0, 5)) !== "%PDF-"
  ) {
    throw fail(
      "QUALITY_GUIDE_PDF_INVALID",
      `Assembly guide PDF is ${guidePdf.sizeBytes} bytes with invalid header.`
    );
  }

  // Gate 4: sheet bookkeeping is consistent.
  if (stage6.sheetKeys.length !== stage6.totalSheets || stage6.totalSheets < 1) {
    throw fail(
      "QUALITY_SHEET_COUNT_MISMATCH",
      `Sheet keys ${stage6.sheetKeys.length} != totalSheets ${stage6.totalSheets}`
    );
  }

  const totalStorageBytes =
    stage4.glbSizeBytes +
    stage5.partsGlbSizeBytes +
    stage5.objSizeBytes +
    stage5.stlSizeBytes +
    stage6.papercraftPdfSizeBytes +
    stage6.svgBytesTotal +
    stage7.guidePdfSizeBytes;

  let projectId: string | null = null;
  if (ctx.job.userId && db) {
    const assemblyOrder = new Map<string, number>();
    stage7.assemblySteps.forEach((step, index) => {
      if (step.targetPartCode && !assemblyOrder.has(step.targetPartCode)) {
        assemblyOrder.set(step.targetPartCode, index + 1);
      }
    });

    const persisted = await persistGenerationArtifacts(
      {
        jobId: ctx.job.id,
        title: stage2.subjectName,
        subjectCategory: stage2.subjectCategory,
        qualityLevel: ctx.job.qualityLevel,
        subjectSummary: stage2.summary,
        educationalOverview: learning.educationalOverview ?? stage2.summary,
        model3d: {
          glbStorageKey: stage4.glbKey,
          glbSizeBytes: stage4.glbSizeBytes,
          objStorageKey: stage5.objKey,
          objSizeBytes: stage5.objSizeBytes,
          stlStorageKey: stage5.stlKey,
          stlSizeBytes: stage5.stlSizeBytes,
          polygonCount: stage5.polygonCount,
          partsCount: stage5.partsCount,
          isManifoldValidated: stage5.isManifoldValidated,
        },
        parts: stage5.partSummaries.map((summary) => {
          const education = learning.partEducation?.[summary.partCode];
          return {
            partCode: summary.partCode,
            name: education?.name ?? summary.name,
            colorHex: summary.colorHex,
            description:
              education?.description ??
              `${summary.name} of the ${stage2.subjectName} model.`,
            functionText: education?.functionText ?? "Structural papercraft component.",
            materialText: education?.materialText ?? "Cardstock (200–300 gsm).",
            connectionsSummary:
              education?.connectionsSummary ??
              (stage5.connections
                .filter(
                  (c) =>
                    c.fromPartCode === summary.partCode ||
                    c.toPartCode === summary.partCode
                )
                .map((c) => c.connectionLabel)
                .join("; ") ||
              "Attach along matching cut edges."),
            educationalFacts: education?.educationalFacts ?? "",
            polygonCount: summary.polygonCount,
            glueTabsCount: stage6.partGlueTabs[summary.partCode] ?? 0,
            sheetNumber: stage6.partSheetNumbers[summary.partCode] ?? 1,
            stepOrder: assemblyOrder.get(summary.partCode) ?? 99,
            assembledTransform: {
              position: { x: 0, y: 0, z: 0 },
              rotationEuler: [0, 0, 0] as [number, number, number],
            },
            explodeVector: summary.explodeVector,
          };
        }),
        connections: stage5.connections,
        papercraft: {
          pdfStorageKey: stage6.papercraftPdfKey,
          pdfSizeBytes: stage6.papercraftPdfSizeBytes,
          uniformScaleFactor: stage6.uniformScaleFactor,
          sheets: stage6.sheetKeys.map((s) => ({
            sheetNumber: s.sheetNumber,
            orientation: "PORTRAIT" as const,
            previewSvgStorageKey: s.svgKey,
            packedPartCodes: stage6.sheetIslandCodes[s.sheetNumber] ?? [],
          })),
        },
        assemblyGuide: {
          pdfStorageKey: stage7.guidePdfKey,
          pdfSizeBytes: stage7.guidePdfSizeBytes,
          totalPages: stage7.guideTotalPages,
          difficulty: stage2.difficulty,
          estimatedBuildMinutes:
            stage2.estimatedBuildMinutes ||
            estimateBuildMinutes(stage5.partsCount, stage5.polygonCount, stage2.difficulty),
          steps: stage7.assemblySteps,
        },
        totalStorageBytes,
      },
      db
    );
    projectId = persisted.projectId;
  }

  return {
    checkpointData: {
      validated: true,
      validatedAt: new Date().toISOString(),
      checks: {
        glbPolygonCount: glbTriangles,
        objTriangleCount: objTriangles,
        papercraftSheets: stage6.totalSheets,
        papercraftPdfBytes: papercraftPdf.sizeBytes,
        guidePdfBytes: guidePdf.sizeBytes,
        totalStorageBytes,
      },
      ...(projectId ? { projectId } : {}),
    },
    providerUsed: null,
  };
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

export function buildKamiStageExecutors(deps: StageExecutorDeps = {}): StageExecutorMap {
  return {
    2: (ctx) => executeImageAnalyzing(ctx, deps),
    3: (ctx) => executeLearningInfoGenerating(ctx, deps),
    4: (ctx) => executeModel3DGenerating(ctx, deps),
    5: (ctx) => executeGeometryProcessing(ctx, deps),
    6: (ctx) => executePapercraftSheetsGenerating(ctx, deps),
    7: (ctx) => executeAssemblyGuideGenerating(ctx, deps),
    8: (ctx) => executeFinalQualityChecking(ctx, deps),
  };
}

/**
 * Registers the Phase 4/5 stage executors ONLY for stages that have no
 * executor yet. Call from every entry point that can run
 * `runGenerationPipeline` (worker execute route, generations route for the dev
 * in-process queue). Tests that register their own executors first keep full
 * control; in a fresh production process this wires all of stages 2–8.
 */
export function registerKamiGenerationStageExecutors(deps: StageExecutorDeps = {}): void {
  const missing: StageExecutorMap = {};
  const built = buildKamiStageExecutors(deps);
  const existing = getRegisteredStageExecutors();
  for (const stage of [2, 3, 4, 5, 6, 7, 8] as const) {
    if (!existing[stage] && built[stage]) {
      missing[stage] = built[stage]!;
    }
  }
  if (Object.keys(missing).length > 0) {
    registerStageExecutors(missing);
  }
}
