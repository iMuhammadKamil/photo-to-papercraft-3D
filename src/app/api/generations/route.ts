import "server-only";
import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { consumeGuestDemoGeneration } from "@/server/auth/guest-service";
import { assertNotInMaintenance } from "@/server/auth/guards";
import type { AllowedImageMimeType } from "@/server/config/constants";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import {
  QuotaExceededError,
  UnauthorizedError,
  ValidationError,
} from "@/server/http/errors";
import { getClientIp } from "@/server/http/request-utils";
import { createGenerationJob, failJobStage, listGenerationJobs } from "@/server/jobs/job-service";
import { createJobQueueDispatcher } from "@/server/jobs/worker-dispatcher";
import { registerKamiGenerationStageExecutors } from "@/server/jobs/stage-executors";
import { assertGenerationQuotaAvailable } from "@/server/quotas/quota-service";
import { getEffectiveSystemSettings } from "@/server/repositories/system-settings.repo";
import { validateUploadedImageBuffer } from "@/server/security/file-validator";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";
import { createStorageService } from "@/server/storage/storage-service";
import { paginationQuerySchema, qualityLevelSchema } from "@/shared/schemas/common.schema";
import { z } from "zod";

const GENERATION_CREATE_RATE_LIMIT = { limit: 10, windowMs: 60_000 } as const;

/**
 * GET /api/generations — the caller's generation history (user or guest)
 * with status filter, ordering and pagination. Powers the dashboard history
 * view and guest demo history.
 */
export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const auth = await getCurrentAuth(request, db);
  if (auth.kind === "anonymous") {
    throw new UnauthorizedError(
      "Sign in or initialize a guest demo session to view generation history."
    );
  }

  const query = paginationQuerySchema
    .extend({
      status: z
        .enum(["PENDING", "IN_PROGRESS", "COMPLETED", "FAILED", "CANCELED", "ALL"])
        .default("ALL"),
      sort: z.enum(["newest", "oldest"]).default("newest"),
    })
    .parse({
      page: request.nextUrl.searchParams.get("page") ?? undefined,
      pageSize: request.nextUrl.searchParams.get("pageSize") ?? undefined,
      status: request.nextUrl.searchParams.get("status") ?? undefined,
      sort: request.nextUrl.searchParams.get("sort") ?? undefined,
    });

  const result = await listGenerationJobs({
    userId: auth.kind === "user" ? auth.user.id : null,
    guestSessionId: auth.kind === "guest" ? auth.guest.id : null,
    status: query.status === "ALL" ? undefined : query.status,
    page: query.page,
    pageSize: query.pageSize,
    sort: query.sort,
    db,
  });

  return apiSuccess(
    {
      jobs: result.jobs,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / query.pageSize)),
      },
    },
    { requestId: ctx.requestId }
  );
});

const MIME_TO_EXT: Record<AllowedImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function sanitizeOriginalFileName(rawName?: string | null): string {
  const cleaned = (rawName ?? "upload")
    .replace(/[^\w.\- ]+/g, "_")
    .trim()
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : "upload";
}

async function parseMultipartUpload(request: NextRequest): Promise<{
  bytes: Uint8Array;
  declaredMimeType?: string;
  originalFileName: string;
  qualityLevel: "SIMPLE" | "STANDARD" | "DETAILED";
}> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw new ValidationError(
      "Expected multipart/form-data with 'image' file and 'qualityLevel'."
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    throw new ValidationError("Malformed multipart/form-data upload.");
  }

  const rawQuality = formData.get("qualityLevel") ?? formData.get("quality");
  const normalizedQuality =
    typeof rawQuality === "string" ? rawQuality.trim().toUpperCase() : "";
  const qualityParsed = qualityLevelSchema.safeParse(normalizedQuality);
  if (!qualityParsed.success) {
    throw new ValidationError(
      "Please select a valid model quality level (SIMPLE, STANDARD, or DETAILED) before generating."
    );
  }

  const fileEntry = formData.get("image") ?? formData.get("file");
  if (!fileEntry || typeof fileEntry === "string") {
    throw new ValidationError("An image file is required.");
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
  return {
    bytes,
    declaredMimeType: fileEntry.type || undefined,
    originalFileName: sanitizeOriginalFileName(fileEntry.name),
    qualityLevel: qualityParsed.data,
  };
}

export const POST = withApiHandler(async (request: NextRequest, ctx) => {
  const env = getServerEnv();
  await enforceRequestRateLimit(
    getClientIp(request),
    { bucket: "generations-create", ...GENERATION_CREATE_RATE_LIMIT },
    env.RATE_LIMIT_SALT
  );

  const db = getDbClient();
  const auth = await getCurrentAuth(request, db);

  if (auth.kind === "anonymous") {
    throw new UnauthorizedError(
      "Sign in or initialize a guest demo session before starting a 3D generation."
    );
  }

  await assertNotInMaintenance(db, auth);

  // Parse and binary-validate the uploaded image BEFORE consuming any guest demo slot
  const upload = await parseMultipartUpload(request);
  const validated = validateUploadedImageBuffer(
    upload.bytes,
    upload.declaredMimeType
  );

  // Enforce preflight quota / storage guards BEFORE writing to cloud storage
  if (auth.kind === "user") {
    await assertGenerationQuotaAvailable(auth.user.id, db);
  } else {
    const { guestDemoLimit } = await getEffectiveSystemSettings(db);
    const consumed = await consumeGuestDemoGeneration(
      db,
      auth.guest.id,
      guestDemoLimit
    );
    if (!consumed.granted) {
      throw new QuotaExceededError(
        "You have used your free guest demo generation. Create a free account to generate and save up to 5 models per month."
      );
    }
  }

  const ownerSegment =
    auth.kind === "user" ? auth.user.id : `guest-${auth.guest.id}`;
  const uploadId = crypto.randomUUID();
  const ext = MIME_TO_EXT[validated.detectedMimeType];
  const storageKey = `private/uploads/${ownerSegment}/${uploadId}/original.${ext}`;

  const storage = createStorageService(env);
  const queue = createJobQueueDispatcher(env, { db });

  // Register the Phase 4/5 stage executors so the dev in-process queue can run
  // the full pipeline (no-op in production, which uses the remote worker route).
  registerKamiGenerationStageExecutors();

  await storage.putPrivateObject({
    key: storageKey,
    body: upload.bytes,
    contentType: validated.detectedMimeType,
  });

  let uploadedImageId: string | null = null;
  try {
    const imageRow = await db.uploadedImage.create({
      data: {
        id: uploadId,
        ownerUserId: auth.kind === "user" ? auth.user.id : null,
        guestSessionId: auth.kind === "guest" ? auth.guest.id : null,
        storageKey,
        originalFileName: upload.originalFileName,
        mimeType: validated.detectedMimeType,
        sizeBytes: validated.sizeBytes,
        sha256Hash: validated.sha256Hash,
        suitabilityStatus: "PENDING",
      },
      select: { id: true },
    });
    uploadedImageId = imageRow.id;

    const job = await createGenerationJob(
      {
        uploadedImageId: imageRow.id,
        qualityLevel: upload.qualityLevel,
        userId: auth.kind === "user" ? auth.user.id : null,
        guestSessionId: auth.kind === "guest" ? auth.guest.id : null,
        markUploadStageCompleted: true,
        uploadStageCheckpoint: {
          uploadedImageId: imageRow.id,
          storageKey,
          mimeType: validated.detectedMimeType,
          sizeBytes: validated.sizeBytes,
        },
      },
      db
    );

    try {
      await queue.enqueueGeneration({
        jobId: job.id,
        uploadedImageId: imageRow.id,
        qualityLevel: job.qualityLevel,
        resumeFromStage: 2,
      });
    } catch (dispatchErr) {
      // Preserve uploaded Stage 1 work & mark Stage 2 retry-eligible so user never re-uploads
      await failJobStage({
        jobId: job.id,
        stageNumber: 2,
        errorCode: "WORKER_DISPATCH_FAILED",
        userFacingError:
          "Generation worker is temporarily busy. Your upload is saved and ready to retry.",
        errorDetail:
          dispatchErr instanceof Error
            ? dispatchErr.message
            : "Worker enqueue error",
        httpStatus: 503,
        db,
      });
      throw dispatchErr;
    }

    return apiSuccess({ job }, { status: 202, requestId: ctx.requestId });
  } catch (err) {
    // Clean up orphaned object ONLY if the DB UploadedImage row failed to persist
    if (!uploadedImageId) {
      await storage.deletePrivateObject(storageKey).catch(() => undefined);
    }
    throw err;
  }
});

export const maxDuration = 300;
