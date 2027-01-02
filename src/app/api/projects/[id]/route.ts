import "server-only";
import type { NextRequest } from "next/server";
import { requireUser } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/http/errors";
import { createStorageService } from "@/server/storage/storage-service";
import { getServerEnv } from "@/server/config/env";
import { uuidSchema } from "@/shared/schemas/common.schema";
import { z } from "zod";

const renameProjectSchema = z.object({
  title: z.string().trim().min(1, "Model name is required.").max(120, "Model name is too long."),
});

/**
 * GET /api/projects/:id — full project detail for the workbench (owner or ADMIN).
 * DELETE /api/projects/:id — owner-initiated deletion after UI confirmation:
 * removes the project (cascading model parts, connections, papercraft document,
 * sheets, assembly guide and steps) and best-effort purges the artifact
 * objects from private storage. The generation job record is kept for history.
 */
async function loadOwnedProject(request: NextRequest, projectId: string) {
  const db = getDbClient();
  const user = await requireUser(request, db);
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      model3D: true,
      papercraftDocument: { include: { sheets: { orderBy: { sheetNumber: "asc" } } } },
      assemblyGuide: { include: { steps: { orderBy: { stepNumber: "asc" } } } },
    },
  });
  if (!project) throw new NotFoundError("Project not found.");
  if (project.userId !== user.id && user.role !== "ADMIN") {
    throw new ForbiddenError("You do not have access to this project.");
  }
  return { db, user, project };
}

export const GET = withApiHandler<{ id: string }>(
  async (request: NextRequest, ctx) => {
    const parsedId = uuidSchema.safeParse(ctx.params.id);
    if (!parsedId.success) throw new NotFoundError("Project not found.");

    const { project } = await loadOwnedProject(request, parsedId.data);
    return apiSuccess({ project }, { requestId: ctx.requestId });
  }
);

export const PATCH = withApiHandler<{ id: string }>(
  async (request: NextRequest, ctx) => {
    const parsedId = uuidSchema.safeParse(ctx.params.id);
    if (!parsedId.success) throw new NotFoundError("Project not found.");

    const body = await request.json().catch(() => null);
    const parsed = renameProjectSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Invalid model name.");
    }

    const { db, project } = await loadOwnedProject(request, parsedId.data);
    const updated = await db.project.update({
      where: { id: project.id },
      data: { title: parsed.data.title },
      select: { id: true, title: true, updatedAt: true },
    });

    return apiSuccess({ project: updated }, { requestId: ctx.requestId });
  }
);

export const DELETE = withApiHandler<{ id: string }>(
  async (request: NextRequest, ctx) => {
    const parsedId = uuidSchema.safeParse(ctx.params.id);
    if (!parsedId.success) throw new NotFoundError("Project not found.");

    const { db, user, project } = await loadOwnedProject(request, parsedId.data);

    // Best-effort storage purge of every artifact object owned by the project.
    const env = getServerEnv();
    const storage = createStorageService(env);
    const keys = [
      project.model3D?.glbStorageKey,
      project.model3D?.objStorageKey,
      project.model3D?.stlStorageKey,
      project.papercraftDocument?.pdfStorageKey,
      ...(project.papercraftDocument?.sheets ?? [])
        .map((sheet) => sheet.previewSvgStorageKey)
        .filter((key): key is string => Boolean(key)),
      project.assemblyGuide?.pdfStorageKey,
    ].filter((key): key is string => Boolean(key));
    await Promise.all(
      keys.map((key) => storage.deletePrivateObject(key).catch(() => undefined))
    );

    await db.project.delete({ where: { id: project.id } });

    await db.adminAuditLog
      .create({
        data: {
          adminUserId: user.id,
          action: "project.deleted",
          targetType: "project",
          targetId: project.id,
          detailsJson: { title: project.title, storageKeysPurged: keys.length },
        },
      })
      .catch(() => undefined);

    return apiSuccess({ deleted: true, projectId: project.id }, { requestId: ctx.requestId });
  }
);
