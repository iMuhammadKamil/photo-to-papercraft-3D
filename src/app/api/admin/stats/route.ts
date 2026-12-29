import "server-only";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";

/** GET /api/admin/stats — platform-wide statistics for the admin dashboard. */
export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  await requireAdmin(request, db);

  const now = new Date();
  const yearMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

  const [
    totalUsers,
    newUsersThisMonth,
    totalJobs,
    completedJobs,
    failedJobs,
    runningJobs,
    generationsThisMonth,
    storage,
    providers,
  ] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { createdAt: { gte: new Date(now.getUTCFullYear(), now.getUTCMonth(), 1) } } }),
    db.generationJob.count(),
    db.generationJob.count({ where: { status: "COMPLETED" } }),
    db.generationJob.count({ where: { status: "FAILED" } }),
    db.generationJob.count({ where: { status: { in: ["IN_PROGRESS", "PENDING"] } } }),
    db.monthlyUsageQuota.aggregate({
      where: { yearMonth },
      _sum: { successfulGenerations: true },
    }),
    db.project.aggregate({ _sum: { totalStorageBytes: true }, _count: true }),
    db.aiProviderConfig.findMany({
      select: { providerKey: true, displayName: true, engineType: true, isEnabled: true, isPrimary: true, lastHealthStatus: true },
    }),
  ]);

  return apiSuccess(
    {
      users: { total: totalUsers, newThisMonth: newUsersThisMonth },
      jobs: { total: totalJobs, completed: completedJobs, failed: failedJobs, inFlight: runningJobs },
      generationsThisMonth: generationsThisMonth._sum.successfulGenerations ?? 0,
      projects: { count: storage._count, storageBytes: Number(storage._sum.totalStorageBytes ?? 0) },
      providers,
    },
    { requestId: ctx.requestId }
  );
});
