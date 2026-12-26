import "server-only";
import { z } from "zod";
import type { NextRequest } from "next/server";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import { hashPassword } from "@/server/auth/password";
import {
  createUserSession,
  buildSessionCookieOptions,
} from "@/server/auth/session-service";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import { ConflictError } from "@/server/http/errors";
import { getClientIp } from "@/server/http/request-utils";
import { sendTransactionalNotificationEmail } from "@/server/notifications/notification-service";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email("A valid email is required."),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(72, "Password must be at most 72 characters."),
  name: z.string().trim().min(1).max(80).optional(),
});

export const POST = withApiHandler(async (request: NextRequest, ctx) => {
  const env = getServerEnv();
  await enforceRequestRateLimit(
    getClientIp(request),
    { bucket: "auth-register", ...AUTH_CONSTANTS.AUTH_RATE_LIMIT },
    env.RATE_LIMIT_SALT
  );

  const body = registerSchema.parse(await request.json());
  const db = getDbClient();

  const existing = await db.user.findUnique({
    where: { email: body.email },
    select: { id: true },
  });
  if (existing) {
    throw new ConflictError("An account with this email already exists.");
  }

  const passwordHash = await hashPassword(body.password);
  const user = await db.user.create({
    data: { email: body.email, passwordHash, name: body.name },
    select: { id: true, email: true, name: true, role: true },
  });

  const { token } = await createUserSession(db, user.id, {
    ipAddress: getClientIp(request),
    userAgent: request.headers.get("user-agent"),
  });

  // Best-effort welcome email: never delays or breaks registration.
  const dashboardUrl = `${env.APP_URL.replace(/\/+$/, "")}/dashboard`;
  void sendTransactionalNotificationEmail({
    to: user.email,
    badge: "Welcome",
    subject: "Welcome to Kami 3D Papercraft Studio",
    text: `Hi${user.name ? ` ${user.name}` : ""}, your free Kami Studio account is ready.\nYou have 5 AI 3D generations per month, 5 saved project slots, and full GLB, OBJ, STL and printable A4 PDF exports.`,
    ctaLabel: "Open Your Dashboard",
    ctaUrl: dashboardUrl,
    env,
  }).catch(() => undefined);

  const response = apiSuccess({ user }, { status: 201, requestId: ctx.requestId });
  response.cookies.set(
    AUTH_CONSTANTS.USER_SESSION_COOKIE,
    token,
    buildSessionCookieOptions(AUTH_CONSTANTS.USER_SESSION_TTL_MS)
  );
  return response;
});
