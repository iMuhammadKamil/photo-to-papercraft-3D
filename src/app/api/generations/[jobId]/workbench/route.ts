import "server-only";
import type { NextRequest } from "next/server";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { NotFoundError, UnauthorizedError } from "@/server/http/errors";
import { assertJobAccess, getGenerationJobById } from "@/server/jobs/job-service";
import { uuidSchema } from "@/shared/schemas/common.schema";

/**
 * GET /api/generations/:jobId/workbench
 * Interactive-workbench payload for a completed generation: per-part
 * educational metadata, exploded-view vectors and part connection anchors.
 *
 * Registered users: composed from the persisted project tables.
 * Guest demo jobs: composed from the job checkpoint (geometry part summaries
 * + vision analysis), since guests have no persisted project rows.
 * Ownership is enforced via `assertJobAccess` (owner or ADMIN).
 */

import {
  asWorkbenchVec3 as asVec3,
  composeGuestWorkbench,
  type WorkbenchPayload,
} from "@/server/engine3d/workbench-composer";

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
        "Sign in or use your guest session to access the interactive workbench."
      );
    }

    const job = await getGenerationJobById(parsedId.data, db);
    assertJobAccess(job, auth);

    if (job.status !== "COMPLETED") {
      throw new NotFoundError(
        "The interactive workbench is available once the generation completes."
      );
    }

    if (job.userId) {
      const project = await db.project.findUnique({
        where: { generationJobId: job.id },
        select: {
          id: true,
          title: true,
          subjectSummary: true,
          educationalOverview: true,
          qualityLevel: true,
          model3D: { select: { polygonCount: true, partsCount: true } },
          assemblyGuide: { select: { difficulty: true } },
          parts: {
            orderBy: { stepOrder: "asc" },
            select: {
              partCode: true,
              name: true,
              colorHex: true,
              description: true,
              functionText: true,
              materialText: true,
              connectionsSummary: true,
              educationalFacts: true,
              polygonCount: true,
              glueTabsCount: true,
              sheetNumber: true,
              stepOrder: true,
              assembledTransform: true,
              explodeVector: true,
            },
          },
          partConnections: {
            select: {
              connectionLabel: true,
              fromPart: { select: { partCode: true } },
              toPart: { select: { partCode: true } },
              anchorFromJson: true,
              anchorToJson: true,
            },
          },
        },
      });

      if (project) {
        const payload: WorkbenchPayload = {
          jobId: parsedId.data,
          projectId: project.id,
          title: project.title,
          subjectSummary: project.subjectSummary,
          educationalOverview: project.educationalOverview,
          difficulty: project.assemblyGuide?.difficulty ?? "Intermediate",
          qualityLevel: project.qualityLevel,
          totalPolygons: project.model3D?.polygonCount ?? 0,
          partsCount: project.model3D?.partsCount ?? project.parts.length,
          parts: project.parts.map((part) => {
            const transform = (part.assembledTransform ?? {}) as {
              position?: unknown;
            };
            return {
              partCode: part.partCode,
              name: part.name,
              colorHex: part.colorHex,
              description: part.description,
              functionText: part.functionText,
              materialText: part.materialText,
              connectionsSummary: part.connectionsSummary,
              educationalFacts: part.educationalFacts,
              polygonCount: part.polygonCount,
              glueTabsCount: part.glueTabsCount,
              sheetNumber: part.sheetNumber,
              stepOrder: part.stepOrder,
              explodeVector: asVec3(part.explodeVector, { x: 0, y: 0, z: 0 }),
              assembledPosition: asVec3(transform.position, { x: 0, y: 0, z: 0 }),
            };
          }),
          connections: project.partConnections.map((connection) => ({
            fromPartCode: connection.fromPart.partCode,
            toPartCode: connection.toPart.partCode,
            label: connection.connectionLabel ?? "glued joint",
            anchorFrom: asVec3(connection.anchorFromJson, { x: 0, y: 0, z: 0 }),
            anchorTo: asVec3(connection.anchorToJson, { x: 0, y: 0, z: 0 }),
          })),
        };
        return apiSuccess(payload, { requestId: ctx.requestId });
      }
    }

    // Guest jobs (or user jobs whose project rows are missing): compose the
    // workbench from the job checkpoint.
    const checkpoint = (job.checkpoint ?? { stages: {} }) as unknown as Record<
      string,
      unknown
    >;
    const payload = composeGuestWorkbench(parsedId.data, checkpoint);
    return apiSuccess(payload, { requestId: ctx.requestId });
  }
);
