import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { NotFoundError, ValidationError } from "@/server/http/errors";
import { isDemoAccountEmail } from "@/shared/constants/demo-account";
import { paginationQuerySchema } from "@/shared/schemas/common.schema";

/** GET /api/admin/users — paginated user directory with usage counts. */
export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  await requireAdmin(request, db);

  const query = paginationQuerySchema.extend({
    search: z.string().trim().max(120).optional(),
  }).parse({
    page: request.nextUrl.searchParams.get("page") ?? undefined,
    pageSize: request.nextUrl.searchParams.get("pageSize") ?? undefined,
    search: request.nextUrl.searchParams.get("search") ?? undefined,
  });

  const where = query.search
    ? {
        OR: [
          { email: { contains: query.search, mode: "insensitive" as const } },
          { name: { contains: query.search, mode: "insensitive" as const } },
        ],
      }
    : {};

  const [users, total] = await Promise.all([
    db.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        status: true,
        emailVerified: true,
        themePreference: true,
        createdAt: true,
        projects: { select: { id: true } },
      },
    }),
    db.user.count({ where }),
  ]);

  return apiSuccess(
    {
      users: users.map((user) => ({
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        status: user.status,
        emailVerified: user.emailVerified,
        themePreference: user.themePreference,
        createdAt: user.createdAt,
        projectCount: user.projects.length,
      })),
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

const patchUserSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(["USER", "ADMIN"]).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
});

/** PATCH /api/admin/users — role/status management, audited. */
export const PATCH = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const admin = await requireAdmin(request, db);
  const body = patchUserSchema.parse(await request.json());

  const target = await db.user.findUnique({
    where: { id: body.userId },
    select: { id: true, email: true, role: true, status: true },
  });
  if (!target) throw new NotFoundError("User not found.");
  if (isDemoAccountEmail(target.email) && body.role && body.role !== "USER") {
    throw new ValidationError("The public demo account must remain a standard USER role.");
  }
  if (target.id === admin.id && body.role && body.role !== "ADMIN") {
    throw new ValidationError("Administrators cannot demote their own account.");
  }

  const updated = await db.user.update({
    where: { id: target.id },
    data: {
      ...(body.role ? { role: body.role } : {}),
      ...(body.status ? { status: body.status } : {}),
    },
    select: { id: true, email: true, role: true, status: true },
  });

  await db.adminAuditLog.create({
    data: {
      adminUserId: admin.id,
      action: "user.updated",
      targetType: "user",
      targetId: target.id,
      detailsJson: { before: { role: target.role, status: target.status }, after: body },
      ipAddress: request.headers.get("x-forwarded-for") ?? null,
    },
  });

  return apiSuccess({ user: updated }, { requestId: ctx.requestId });
});
