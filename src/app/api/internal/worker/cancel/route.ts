import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { ValidationError } from "@/server/http/errors";
import { cancelGenerationJob } from "@/server/jobs/job-service";
import {
  WORKER_AUTH_CONSTANTS,
  verifyWorkerRequestSignature,
} from "@/server/jobs/worker-dispatcher";
import { uuidSchema } from "@/shared/schemas/common.schema";

const cancelSchema = z.object({ action: z.literal("cancel"), jobId: uuidSchema });

/** HMAC-signed, idempotent cancel notification; the running pipeline halts when it sees CANCELED. */
export const POST = withApiHandler(async (request: NextRequest, ctx) => {
  const rawBody = await request.text();
  verifyWorkerRequestSignature({
    rawBody,
    timestampHeader: request.headers.get(WORKER_AUTH_CONSTANTS.TIMESTAMP_HEADER),
    signatureHeader: request.headers.get(WORKER_AUTH_CONSTANTS.SIGNATURE_HEADER),
    sharedSecret: getServerEnv().WORKER_SHARED_SECRET,
  });

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw new ValidationError("Invalid JSON payload.");
  }
  const { jobId } = cancelSchema.parse(json);
  const job = await cancelGenerationJob({ jobId, db: getDbClient() });
  return apiSuccess({ jobId, status: job.status }, { requestId: ctx.requestId });
});
