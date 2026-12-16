import "server-only";
import type { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { getDbClient } from "@/server/db/client";
import {
  resolveUserSession,
  type ResolvedSessionUser,
} from "@/server/auth/session-service";
import {
  resolveGuestSession,
  getGuestDemoRemaining,
} from "@/server/auth/guest-service";
import { getEffectiveSystemSettings } from "@/server/repositories/system-settings.repo";

export type CurrentAuth =
  | { kind: "user"; user: ResolvedSessionUser }
  | { kind: "guest"; guest: { id: string; demoGenerationsRemaining: number } }
  | { kind: "anonymous" };

/**
 * Resolves the caller identity for any route handler: authenticated user,
 * guest session, or anonymous. Never throws on missing/invalid cookies.
 */
export async function getCurrentAuth(
  request: NextRequest,
  db: PrismaClient = getDbClient()
): Promise<CurrentAuth> {
  const userToken = request.cookies.get(AUTH_CONSTANTS.USER_SESSION_COOKIE)?.value;
  if (userToken) {
    const user = await resolveUserSession(db, userToken);
    if (user) return { kind: "user", user };
  }

  const guestToken = request.cookies.get(AUTH_CONSTANTS.GUEST_SESSION_COOKIE)?.value;
  if (guestToken) {
    const guest = await resolveGuestSession(db, guestToken);
    if (guest) {
      const { guestDemoLimit } = await getEffectiveSystemSettings(db);
      const demoGenerationsRemaining = await getGuestDemoRemaining(
        db,
        guest.id,
        guestDemoLimit
      );
      return {
        kind: "guest",
        guest: { id: guest.id, demoGenerationsRemaining },
      };
    }
  }

  return { kind: "anonymous" };
}
