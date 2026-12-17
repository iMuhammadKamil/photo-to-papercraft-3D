import "server-only";
import type { NextRequest } from "next/server";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { NotFoundError, UnauthorizedError } from "@/server/http/errors";
import { assertJobAccess, getGenerationJobById } from "@/server/jobs/job-service";
import { listJobArtifactKeys } from "@/server/engine3d/project-artifact-service";
import { createStorageService } from "@/server/storage/storage-service";
import { uuidSchema } from "@/shared/schemas/common.schema";

/**
 * GET /api/generations/:jobId/artifacts
 * Returns short-lived signed download URLs for every generated artifact of a
 * generation job: 3D model (GLB/OBJ/STL), papercraft sheets (PDF + per-sheet
 * SVG previews) and the assembly guide PDF (§13.3: 60..300 s TTL).
 * Ownership is enforced via `assertJobAccess` (owner user/guest or ADMIN).
 */
export const GET = withApiHandler<{ jobId: string }>(
  async (request: NextRequest, ctx) => {
    const parsedId = uuidSchema.safeParse(ctx.params.jobId);
    if (!parsedId.success) {
      throw new NotFoundError("Generation job not found.");
    }

    const db = getDbClient();
    const auth = await getCurrentAuth(request, db);
    if (auth.kind === "anonymous") {
      throw new UnauthorizedError(
        "Sign in or use your guest session to access generation artifacts."
      );
    }

    const job = await getGenerationJobById(parsedId.data, db);
    assertJobAccess(job, auth);

    if (job.status !== "COMPLETED") {
      throw new NotFoundError(
        "Generation artifacts are only available after the job completes."
      );
    }

    const env = getServerEnv();
    const storage = createStorageService(env);
    const artifacts = await listJobArtifactKeys(parsedId.data, db);

    const sign = async (key: string, fileName: string) => {
      if (!key) return null;
      const signed = await storage.getSignedDownloadUrl({
        key,
        expiresInSeconds: 300,
        downloadFileName: fileName,
      });
      return { url: signed.url, expiresAt: signed.expiresAt.toISOString() };
    };

    const glb = await sign(artifacts.model3d.glb.key, "kami-model.glb");
    const obj = artifacts.model3d.obj
      ? await sign(artifacts.model3d.obj.key, "kami-model.obj")
      : null;
    const stl = artifacts.model3d.stl
      ? await sign(artifacts.model3d.stl.key, "kami-model.stl")
      : null;
    const papercraftPdf = await sign(artifacts.papercraft.pdfKey, "kami-papercraft.pdf");
    const sheetPreviews = await Promise.all(
      artifacts.papercraft.sheetPreviews.map(async (sheet) => ({
        sheetNumber: sheet.sheetNumber,
        ...(await sign(sheet.svgKey, `kami-sheet-${sheet.sheetNumber}.svg`)),
      }))
    );
    const assemblyGuide = artifacts.assemblyGuide
      ? await sign(artifacts.assemblyGuide.pdfKey, "kami-assembly-guide.pdf")
      : null;

    return apiSuccess(
      {
        jobId: parsedId.data,
        model3d: { glb, obj, stl },
        papercraft: {
          pdf: papercraftPdf,
          totalSheets: artifacts.papercraft.totalSheets,
          sheetPreviews,
        },
        assemblyGuide,
      },
      { requestId: ctx.requestId }
    );
  }
);
