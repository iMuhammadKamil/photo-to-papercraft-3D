import "server-only";
import type { NextRequest } from "next/server";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { removeBackgroundFromImage } from "@/server/ai/background-removal";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { UnauthorizedError, ValidationError } from "@/server/http/errors";
import { getClientIp } from "@/server/http/request-utils";
import { validateUploadedImageBuffer } from "@/server/security/file-validator";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";

export const maxDuration = 60;

/**
 * Generates a transparent foreground cutout preview for the Upload → Cutout step
 * so the user can confirm "Looks good" or "Try another photo" before starting 3D generation.
 */
export const POST = withApiHandler(async (request: NextRequest, ctx) => {
  const env = getServerEnv();
  await enforceRequestRateLimit(
    getClientIp(request),
    { bucket: "image-cutout", limit: 20, windowMs: 10 * 60 * 1000 },
    env.RATE_LIMIT_SALT
  );

  const db = getDbClient();
  const auth = await getCurrentAuth(request, db);
  if (auth.kind === "anonymous") {
    throw new UnauthorizedError("Sign in or start a guest session first.");
  }

  const formData = await request.formData();
  const fileEntry = formData.get("image") ?? formData.get("file");
  if (!fileEntry || typeof fileEntry === "string") {
    throw new ValidationError("An image file is required.");
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
  const validated = validateUploadedImageBuffer(bytes, fileEntry.type || undefined);

  const result = await removeBackgroundFromImage({
    imageBytes: bytes,
    mimeType: validated.detectedMimeType,
  });

  const dataUrl = `data:image/png;base64,${Buffer.from(result.cutoutBytes).toString("base64")}`;

  return apiSuccess(
    {
      dataUrl,
      width: result.width,
      height: result.height,
      method: result.method,
    },
    { requestId: ctx.requestId }
  );
});
