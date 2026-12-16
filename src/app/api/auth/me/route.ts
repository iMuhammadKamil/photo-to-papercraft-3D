import "server-only";
import type { NextRequest } from "next/server";
import { getDbClient } from "@/server/db/client";
import { getCurrentAuth } from "@/server/auth/current-auth";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";

export const GET = withApiHandler(async (request: NextRequest, ctx) => {
  const auth = await getCurrentAuth(request, getDbClient());

  if (auth.kind === "user") {
    return apiSuccess(
      { authenticated: true, identity: "user", user: auth.user },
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
