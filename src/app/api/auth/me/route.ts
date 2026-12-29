import "server-only";
import type { NextRequest } from "next/server";
import { getDbClient } from "@/server/db/client";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { getUserQuotaSnapshot } from "@/server/quotas/quota-service";

export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const auth = await getCurrentAuth(request, db);

  if (auth.kind === "user") {
    const quota = await getUserQuotaSnapshot(auth.user.id, db);
    const storage = await db.project.aggregate({
      where: { userId: auth.user.id },
      _sum: { totalStorageBytes: true },
    });
    return apiSuccess(
      {
        authenticated: true,
        identity: "user",
        user: auth.user,
        quota,
        storageUsedBytes: Number(storage._sum.totalStorageBytes ?? 0),
      },
      { requestId: ctx.requestId }
    );
  }
  if (auth.kind === "guest") {
    return apiSuccess(
      {
        authenticated: false,
        identity: "guest",
        guest: auth.guest,
      },
      { requestId: ctx.requestId }
    );
  }
  return apiSuccess(
    { authenticated: false, identity: "anonymous" },
    { requestId: ctx.requestId }
  );
});
