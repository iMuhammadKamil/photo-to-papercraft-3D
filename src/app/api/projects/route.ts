import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { requireUser } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { getUserQuotaSnapshot } from "@/server/quotas/quota-service";
import { paginationQuerySchema } from "@/shared/schemas/common.schema";

/**
 * GET /api/projects
 * The signed-in user's saved generation projects with search, filtering and
 * sorting, plus their live quota snapshot for the dashboard.
 */
const listProjectsQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  category: z
    .enum([
      "ANIMAL",
      "HUMAN_FIGURE",
      "PLANT",
      "VEHICLE",
      "BUILDING",
      "FURNITURE",
      "MACHINE",
      "ELECTRONICS",
      "MONUMENT",
      "OTHER",
    ])
    .optional(),
  sort: z.enum(["newest", "oldest", "title", "storage"]).default("newest"),
});

export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const user = await requireUser(request, db);

  const query = listProjectsQuerySchema.parse({
    page: request.nextUrl.searchParams.get("page") ?? undefined,
    pageSize: request.nextUrl.searchParams.get("pageSize") ?? undefined,
    search: request.nextUrl.searchParams.get("search") ?? undefined,
    category: request.nextUrl.searchParams.get("category") ?? undefined,
    sort: request.nextUrl.searchParams.get("sort") ?? undefined,
  });

  const where = {
    userId: user.id,
    ...(query.search
      ? { title: { contains: query.search, mode: "insensitive" as const } }
      : {}),
    ...(query.category ? { subjectCategory: query.category } : {}),
  };

  const orderBy =
    query.sort === "oldest"
      ? { createdAt: "asc" as const }
      : query.sort === "title"
        ? { title: "asc" as const }
        : query.sort === "storage"
          ? { totalStorageBytes: "desc" as const }
          : { createdAt: "desc" as const };

  const [projects, total, quota] = await Promise.all([
    db.project.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        title: true,
        subjectCategory: true,
        qualityLevel: true,
        subjectSummary: true,
        totalStorageBytes: true,
        createdAt: true,
        updatedAt: true,
        generationJobId: true,
        model3D: { select: { polygonCount: true, partsCount: true } },
        papercraftDocument: { select: { totalSheets: true } },
      },
    }),
    db.project.count({ where }),
    getUserQuotaSnapshot(user.id, db),
  ]);

  return apiSuccess(
    {
      projects: projects.map((project) => ({
        ...project,
        totalStorageBytes: Number(project.totalStorageBytes ?? 0),
        polygonCount: project.model3D?.polygonCount ?? 0,
        partsCount: project.model3D?.partsCount ?? 0,
        totalSheets: project.papercraftDocument?.totalSheets ?? 0,
        model3D: undefined,
        papercraftDocument: undefined,
      })),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
      quota,
    },
    { requestId: ctx.requestId }
  );
});
