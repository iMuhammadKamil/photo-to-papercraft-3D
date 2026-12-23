import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { verifyPassword } from "@/server/auth/password";
import {
  createUserSession,
  buildSessionCookieOptions,
} from "@/server/auth/session-service";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import {
  ForbiddenError,
  InvalidCredentialsError,
} from "@/server/http/errors";
import { getClientIp } from "@/server/http/request-utils";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(72),
});

export const POST = withApiHandler(async (request: NextRequest, ctx) => {
  const env = getServerEnv();
  await enforceRequestRateLimit(
    getClientIp(request),
    { bucket: "auth-login", ...AUTH_CONSTANTS.AUTH_RATE_LIMIT },
    env.RATE_LIMIT_SALT
  );

  const body = loginSchema.parse(await request.json());
  const db = getDbClient();

  const user = await db.user.findUnique({ where: { email: body.email } });
  // Uniform failure for unknown email and wrong password (no enumeration).
  if (!user || !user.passwordHash) {
    throw new InvalidCredentialsError();
  }
  if (user.status !== "ACTIVE") {
    throw new ForbiddenError("This account is not allowed to sign in.");
  }
  const passwordOk = await verifyPassword(body.password, user.passwordHash);
  if (!passwordOk) {
    throw new InvalidCredentialsError();
  }

  const { token } = await createUserSession(db, user.id, {
    ipAddress: getClientIp(request),
    userAgent: request.headers.get("user-agent"),
  });

  const response = apiSuccess(
    { user: { id: user.id, email: user.email, name: user.name, role: user.role } },
    { requestId: ctx.requestId }
  );
  response.cookies.set(
    AUTH_CONSTANTS.USER_SESSION_COOKIE,
    token,
    buildSessionCookieOptions(AUTH_CONSTANTS.USER_SESSION_TTL_MS)
  );
  return response;
});
