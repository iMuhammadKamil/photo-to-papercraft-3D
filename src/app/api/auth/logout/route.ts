import "server-only";
import type { NextRequest } from "next/server";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { getDbClient } from "@/server/db/client";
import {
  revokeUserSession,
  buildSessionCookieOptions,
} from "@/server/auth/session-service";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";

export const POST = withApiHandler(async (request: NextRequest, ctx) => {
  const db = getDbClient();
  const token = request.cookies.get(AUTH_CONSTANTS.USER_SESSION_COOKIE)?.value;
  const revoked = await revokeUserSession(db, token);

  const response = apiSuccess({ revoked }, { requestId: ctx.requestId });
  // Clear the cookie regardless: maxAge 0 expires it immediately in the browser.
  response.cookies.set(
    AUTH_CONSTANTS.USER_SESSION_COOKIE,
    "",
    { ...buildSessionCookieOptions(AUTH_CONSTANTS.USER_SESSION_TTL_MS), maxAge: 0 }
  );
  return response;
});
