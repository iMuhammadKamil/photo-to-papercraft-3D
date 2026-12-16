import "server-only";
import type { NextRequest } from "next/server";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import {
  createGuestSession,
  resolveGuestSession,
  getGuestDemoRemaining,
  hashGuestIp,
} from "@/server/auth/guest-service";
import { buildSessionCookieOptions } from "@/server/auth/session-service";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { getClientIp } from "@/server/http/request-utils";
import { getEffectiveSystemSettings } from "@/server/repositories/system-settings.repo";

/**
 * Resolves the caller's guest session or issues a new one. The free demo
 * generation counter lives server-side on the guest session row; the cookie
 * only carries the opaque random token.
 */
export const POST = withApiHandler(async (request: NextRequest, ctx) => {
  const env = getServerEnv();
  const db = getDbClient();
  const { guestDemoLimit } = await getEffectiveSystemSettings(db);

  const existingToken = request.cookies.get(
    AUTH_CONSTANTS.GUEST_SESSION_COOKIE
  )?.value;
  const existing = await resolveGuestSession(db, existingToken);

  let token: string;
  let guestId: string;

  if (existing) {
    token = existingToken as string;
    guestId = existing.id;
  } else {
    const created = await createGuestSession(db, {
      ipHash: hashGuestIp(getClientIp(request), env.RATE_LIMIT_SALT),
    });
    token = created.token;
    guestId = created.guestId;
  }

  const demoGenerationsRemaining = await getGuestDemoRemaining(
    db,
    guestId,
    guestDemoLimit
  );

  const response = apiSuccess(
    { guestId, demoLimit: guestDemoLimit, demoGenerationsRemaining },
    { requestId: ctx.requestId }
  );
  response.cookies.set(
    AUTH_CONSTANTS.GUEST_SESSION_COOKIE,
    token,
    buildSessionCookieOptions(AUTH_CONSTANTS.GUEST_SESSION_TTL_MS)
  );
  return response;
});
