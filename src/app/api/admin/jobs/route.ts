import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { paginationQuerySchema } from "@/shared/schemas/common.schema";

/**
 * GET /api/admin/jobs — job monitoring: recent generation jobs with owner
 * email, stage progress and error details (error monitoring view).
 */
export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  await requireAdmin(request, db);

  const query = paginationQuerySchema.extend({
    status: z
      .enum(["PENDING", "IN_PROGRESS", "COMPLETED", "FAILED", "CANCELED", "ALL"])
      .default("ALL"),
  }).parse({
    page: request.nextUrl.searchParams.get("page") ?? undefined,
    pageSize: request.nextUrl.searchParams.get("pageSize") ?? undefined,
    status: request.nextUrl.searchParams.get("status") ?? undefined,
  });

  const where = query.status === "ALL" ? {} : { status: query.status };
  const [jobs, total] = await Promise.all([
    db.generationJob.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        status: true,
        currentStage: true,
        qualityLevel: true,
        retryCount: true,
        errorCode: true,
        userFacingError: true,
        totalCostUsd: true,
        createdAt: true,
        startedAt: true,
        completedAt: true,
        user: { select: { email: true, name: true } },
        guestSessionId: true,
      },
    }),
    db.generationJob.count({ where }),
  ]);

  return apiSuccess(
    {
      jobs,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    },
    { requestId: ctx.requestId }
  );
});
