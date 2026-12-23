import "server-only";
import type { NextRequest } from "next/server";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { NotFoundError } from "@/server/http/errors";
import { getClientIp } from "@/server/http/request-utils";
import { assertJobAccess, cancelGenerationJob, getGenerationJobById } from "@/server/jobs/job-service";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";
import { uuidSchema } from "@/shared/schemas/common.schema";

const GENERATION_CANCEL_RATE_LIMIT = { limit: 10, windowMs: 60_000 } as const;

/**
 * POST /api/generations/:jobId/cancel — cancels a queued or in-flight job
 * owned by the caller (§16.5). Completed stages and checkpoints remain
 * recorded; the monthly quota is not credited for canceled runs.
 */
export const POST = withApiHandler<{ jobId: string }>(
  async (request: NextRequest, ctx) => {
    const env = getServerEnv();
    await enforceRequestRateLimit(
      getClientIp(request),
      { bucket: "generations-cancel", ...GENERATION_CANCEL_RATE_LIMIT },
      env.RATE_LIMIT_SALT
    );

    const jobId = uuidSchema.parse(ctx.params.jobId);
    const db = getDbClient();
    const auth = await getCurrentAuth(request, db);
    const job = await getGenerationJobById(jobId, db);
    assertJobAccess(job, auth);

    if (job.status !== "PENDING" && job.status !== "IN_PROGRESS") {
      throw new NotFoundError(
        "Only queued or in-flight generations can be canceled."
      );
    }

    const canceled = await cancelGenerationJob({ jobId, db });
    return apiSuccess({ job: canceled }, { requestId: ctx.requestId });
  }
);
