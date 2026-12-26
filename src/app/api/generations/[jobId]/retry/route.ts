import "server-only";
import type { NextRequest } from "next/server";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { assertNotInMaintenance } from "@/server/auth/guards";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { getClientIp } from "@/server/http/request-utils";
import {
  assertJobAccess,
  failJobStage,
  getGenerationJobById,
  prepareEligibleJobRetry,
} from "@/server/jobs/job-service";
import { createJobQueueDispatcher } from "@/server/jobs/worker-dispatcher";
import { assertGenerationQuotaAvailable } from "@/server/quotas/quota-service";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";
import { uuidSchema } from "@/shared/schemas/common.schema";

const GENERATION_RETRY_RATE_LIMIT = { limit: 10, windowMs: 60_000 } as const;

export const POST = withApiHandler<{ jobId: string }>(
  async (request: NextRequest, ctx) => {
    const env = getServerEnv();
    await enforceRequestRateLimit(
      getClientIp(request),
      { bucket: "generations-retry", ...GENERATION_RETRY_RATE_LIMIT },
      env.RATE_LIMIT_SALT
    );

    const jobId = uuidSchema.parse(ctx.params.jobId);
    const db = getDbClient();

    const [auth, existingJob] = await Promise.all([
      getCurrentAuth(request, db),
      getGenerationJobById(jobId, db),
    ]);

    assertJobAccess(existingJob, auth);
    await assertNotInMaintenance(db, auth);

    // Ensure registered user still has monthly quota & project storage room before resuming
    if (existingJob.userId) {
      await assertGenerationQuotaAvailable(existingJob.userId, db);
    }

    const queue = createJobQueueDispatcher(env, { db });
    const { job, resumeFromStage } = await prepareEligibleJobRetry({
      jobId,
      db,
    });

    try {
      await queue.enqueueGeneration({
        jobId: job.id,
        uploadedImageId: job.uploadedImageId,
        qualityLevel: job.qualityLevel,
        resumeFromStage,
      });
    } catch (dispatchErr) {
      await failJobStage({
        jobId: job.id,
        stageNumber: resumeFromStage,
        errorCode: "WORKER_DISPATCH_FAILED",
        userFacingError:
          "Generation worker is temporarily busy. Please try retrying again shortly.",
        errorDetail:
          dispatchErr instanceof Error
            ? dispatchErr.message
            : "Worker enqueue error",
        httpStatus: 503,
        db,
      });
      throw dispatchErr;
    }

    return apiSuccess(
      { job, resumeFromStage },
      { status: 202, requestId: ctx.requestId }
    );
  }
);

export const maxDuration = 300;
