import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { requireUser } from "@/server/auth/guards";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { listUserNotifications } from "@/server/notifications/notification-service";
import { paginationQuerySchema } from "@/shared/schemas/common.schema";

const listNotificationsQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const user = await requireUser(request, db);

  const query = listNotificationsQuerySchema.parse({
    page: request.nextUrl.searchParams.get("page") ?? undefined,
    pageSize: request.nextUrl.searchParams.get("pageSize") ?? undefined,
    unreadOnly: request.nextUrl.searchParams.get("unreadOnly") ?? undefined,
  });

  const result = await listUserNotifications({
    userId: user.id,
    page: query.page,
    pageSize: query.pageSize,
    unreadOnly: query.unreadOnly,
    db,
  });

  return apiSuccess(result, { requestId: ctx.requestId });
});
