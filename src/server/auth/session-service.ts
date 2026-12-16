import "server-only";
import type { PrismaClient } from "@prisma/client";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { generateSessionToken, hashSessionToken } from "@/server/auth/tokens";

type SessionDb = Pick<PrismaClient, "session" | "user">;

export interface CreatedSession {
  token: string;
  expiresAt: Date;
}

export interface ResolvedSessionUser {
  id: string;
  email: string;
  name: string | null;
  role: string;
  status: string;
  emailVerified: boolean;
}

export interface SessionRequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export async function createUserSession(
  db: SessionDb,
  userId: string,
  meta: SessionRequestMeta = {}
): Promise<CreatedSession> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + AUTH_CONSTANTS.USER_SESSION_TTL_MS);
  await db.session.create({
    data: {
      userId,
      tokenHash: hashSessionToken(token),
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
      expiresAt,
    },
  });
  return { token, expiresAt };
}

/**
 * Resolves a session token to its active user. Expired sessions and sessions
 * of non-ACTIVE users are lazily revoked (deleted) and resolve to null.
 */
export async function resolveUserSession(
  db: SessionDb,
  token: string | undefined | null
): Promise<ResolvedSessionUser | null> {
  if (!token) return null;

  const session = await db.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: true },
  });
  if (!session) return null;

  const now = new Date();
  if (session.expiresAt <= now || session.user.status !== "ACTIVE") {
    await db.session
      .delete({ where: { id: session.id } })
      .catch(() => undefined);
    return null;
  }

  await db.session
    .update({ where: { id: session.id }, data: { lastAccessedAt: now } })
    .catch(() => undefined);

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role,
    status: session.user.status,
    emailVerified: session.user.emailVerified,
  };
}

/** Hard revocation (logout). Returns true when a session row was deleted. */
export async function revokeUserSession(
  db: SessionDb,
  token: string | undefined | null
): Promise<boolean> {
  if (!token) return false;
  const result = await db.session.deleteMany({
    where: { tokenHash: hashSessionToken(token) },
  });
  return result.count > 0;
}

export function buildSessionCookieOptions(ttlMs: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(ttlMs / 1000),
  };
}
