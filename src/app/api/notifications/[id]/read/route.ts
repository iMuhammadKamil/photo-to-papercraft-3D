import "server-only";
import type { NextRequest } from "next/server";
import { requireUser } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { markNotificationAsRead } from "@/server/notifications/notification-service";
import { uuidSchema } from "@/shared/schemas/common.schema";

export const PATCH = withApiHandler<{ id: string }>(
  async (request: NextRequest, ctx) => {
    const notificationId = uuidSchema.parse(ctx.params.id);
    const db = getDbClient();
    const user = await requireUser(request, db);

    const notification = await markNotificationAsRead({
      notificationId,
      userId: user.id,
      db,
    });

    return apiSuccess({ notification }, { requestId: ctx.requestId });
  }
);
