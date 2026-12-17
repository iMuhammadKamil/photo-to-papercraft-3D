import "server-only";
import type { NextRequest } from "next/server";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import {
  assertJobAccess,
  getGenerationJobById,
} from "@/server/jobs/job-service";
import { uuidSchema } from "@/shared/schemas/common.schema";

export const GET = withApiHandler<{ jobId: string }>(
  async (request: NextRequest, ctx) => {
    const jobId = uuidSchema.parse(ctx.params.jobId);
    const db = getDbClient();

    const [auth, job] = await Promise.all([
      getCurrentAuth(request, db),
      getGenerationJobById(jobId, db),
    ]);

    assertJobAccess(job, auth);

    return apiSuccess({ job }, { requestId: ctx.requestId });
  }
);
