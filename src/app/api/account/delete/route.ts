import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { requestAndExecuteAccountDeletion } from "@/server/account/account-service";
import { requireUser } from "@/server/auth/guards";
import { buildSessionCookieOptions } from "@/server/auth/session-service";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { withApiHandler } from "@/server/http/api-handler";
import { apiErrorFromUnknown, apiSuccess } from "@/server/http/api-response";
import { ForbiddenError, ServiceUnavailableError } from "@/server/http/errors";
import { getClientIp } from "@/server/http/request-utils";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";
import { isDemoAccountEmail } from "@/shared/constants/demo-account";

const deleteAccountSchema = z.object({
  confirmation: z.string().min(1),
  password: z.string().max(72).optional(),
});

export const DELETE = withApiHandler(async (request: NextRequest, ctx) => {
  const env = getServerEnv();
  await enforceRequestRateLimit(
    getClientIp(request),
    { bucket: "account-delete", ...AUTH_CONSTANTS.AUTH_RATE_LIMIT },
    env.RATE_LIMIT_SALT
  );

  const db = getDbClient();
  const sessionUser = await requireUser(request, db);
  if (isDemoAccountEmail(sessionUser.email)) {
    throw new ForbiddenError("The shared public demo account cannot be deleted.");
  }
  const body = deleteAccountSchema.parse(await request.json());
  const sessionToken = request.cookies.get(
    AUTH_CONSTANTS.USER_SESSION_COOKIE
  )?.value;

  try {
    const result = await requestAndExecuteAccountDeletion({
      userId: sessionUser.id,
      sessionToken,
      confirmation: body.confirmation,
      password: body.password,
      db,
    });

    const response = apiSuccess(
      { deleted: result.deleted },
      { requestId: ctx.requestId }
    );
    response.cookies.set(AUTH_CONSTANTS.USER_SESSION_COOKIE, "", {
      ...buildSessionCookieOptions(AUTH_CONSTANTS.USER_SESSION_TTL_MS),
      maxAge: 0,
    });
    return response;
  } catch (err) {
    // If Phase A already locked the account to PENDING_DELETION and revoked
    // sessions before R2 threw 503, clear the browser cookie immediately too.
    if (err instanceof ServiceUnavailableError) {
      const errResp = apiErrorFromUnknown(err, { requestId: ctx.requestId });
      errResp.cookies.set(AUTH_CONSTANTS.USER_SESSION_COOKIE, "", {
        ...buildSessionCookieOptions(AUTH_CONSTANTS.USER_SESSION_TTL_MS),
        maxAge: 0,
      });
      return errResp;
    }
    throw err;
  }
});
