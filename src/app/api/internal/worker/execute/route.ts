import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { retryPendingAccountDeletions } from "@/server/account/account-service";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { ValidationError } from "@/server/http/errors";
import { runGenerationPipeline } from "@/server/jobs/pipeline-runner";
import { registerKamiGenerationStageExecutors } from "@/server/jobs/stage-executors";
import {
  WORKER_AUTH_CONSTANTS,
  verifyWorkerRequestSignature,
} from "@/server/jobs/worker-dispatcher";
import {
  generationStageNumberSchema,
  qualityLevelSchema,
  uuidSchema,
} from "@/shared/schemas/common.schema";
import type { GenerationStageNumber } from "@/shared/types/domain";

// Phase 4/5 stage executors (vision, learning, image-to-3D, geometry,
// papercraft, quality) must be registered before the pipeline runs.
registerKamiGenerationStageExecutors();

const executeActionSchema = z.object({
  action: z.literal("execute").optional(),
  jobId: uuidSchema,
  uploadedImageId: uuidSchema.optional(),
  qualityLevel: qualityLevelSchema.optional(),
  resumeFromStage: generationStageNumberSchema.optional(),
  sweepPendingDeletions: z.boolean().optional(),
});

const sweepDeletionsActionSchema = z.object({
  action: z.literal("sweep_deletions"),
  batchSize: z.number().int().min(1).max(100).optional(),
});

export const POST = withApiHandler(async (request: NextRequest, ctx) => {
  const env = getServerEnv();
  const rawBody = await request.text();

  verifyWorkerRequestSignature({
    rawBody,
    timestampHeader: request.headers.get(
      WORKER_AUTH_CONSTANTS.TIMESTAMP_HEADER
    ),
    signatureHeader: request.headers.get(
      WORKER_AUTH_CONSTANTS.SIGNATURE_HEADER
    ),
    sharedSecret: env.WORKER_SHARED_SECRET,
  });

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    throw new ValidationError("Invalid JSON payload.");
  }

  const db = getDbClient();

  if (
    jsonBody &&
    typeof jsonBody === "object" &&
    (jsonBody as Record<string, unknown>).action === "sweep_deletions"
  ) {
    const parsed = sweepDeletionsActionSchema.parse(jsonBody);
    const sweep = await retryPendingAccountDeletions({
      db,
      batchSize: parsed.batchSize,
    });
    return apiSuccess(
      { action: "sweep_deletions", sweep },
      { requestId: ctx.requestId }
    );
  }

  const payload = executeActionSchema.parse(jsonBody);
  const result = await runGenerationPipeline({
    jobId: payload.jobId,
    resumeFromStage: payload.resumeFromStage as
      | GenerationStageNumber
      | undefined,
    db,
  });

  if (payload.sweepPendingDeletions) {
    await retryPendingAccountDeletions({ db, batchSize: 5 }).catch(
      () => undefined
    );
  }

  return apiSuccess(
    {
      claimed: result.claimed,
      jobId: result.job.id,
      status: result.job.status,
      currentStage: result.job.currentStage,
    },
    { requestId: ctx.requestId }
  );
});

export const maxDuration = 300;
