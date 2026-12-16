import "server-only";
import type { PrismaClient } from "@prisma/client";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { generateSessionToken, hashSessionToken } from "@/server/auth/tokens";
import { sha256Hex } from "@/server/security/crypto";

type GuestDb = Pick<PrismaClient, "guestSession">;

export interface CreatedGuestSession {
  token: string;
  guestId: string;
  expiresAt: Date;
}

export interface ResolvedGuestSession {
  id: string;
  demoGenerationsUsed: number;
}

export function hashGuestIp(ip: string, salt: string): string {
  return sha256Hex(`${salt}:${ip}`);
}

export async function createGuestSession(
  db: GuestDb,
  meta: { ipHash?: string | null } = {}
): Promise<CreatedGuestSession> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + AUTH_CONSTANTS.GUEST_SESSION_TTL_MS);
  const guest = await db.guestSession.create({
    data: {
      sessionTokenHash: hashSessionToken(token),
      ipHash: meta.ipHash ?? null,
      expiresAt,
    },
    select: { id: true },
  });
  return { token, guestId: guest.id, expiresAt };
}

export async function resolveGuestSession(
  db: GuestDb,
  token: string | undefined | null
): Promise<ResolvedGuestSession | null> {
  if (!token) return null;

  const guest = await db.guestSession.findUnique({
    where: { sessionTokenHash: hashSessionToken(token) },
    select: { id: true, demoGenerationsUsed: true, expiresAt: true },
  });
  if (!guest) return null;

  if (guest.expiresAt <= new Date()) {
    await db.guestSession.delete({ where: { id: guest.id } }).catch(() => undefined);
    return null;
  }

  return { id: guest.id, demoGenerationsUsed: guest.demoGenerationsUsed };
}

export async function getGuestDemoRemaining(
  db: GuestDb,
  guestId: string,
  limit: number
): Promise<number> {
  const guest = await db.guestSession.findUnique({
    where: { id: guestId },
    select: { demoGenerationsUsed: true },
  });
  if (!guest) return 0;
  return Math.max(0, limit - guest.demoGenerationsUsed);
}

/**
 * Atomically consumes one free guest demo generation. The conditional
 * `updateMany` (demoGenerationsUsed < limit, not expired) makes the check
 * race-free under concurrent requests — over-consumption is impossible.
 * The limit comes from the live `guest_demo_generations_per_session` setting.
 */
export async function consumeGuestDemoGeneration(
  db: GuestDb,
  guestId: string,
  limit: number
): Promise<{ granted: boolean; remaining: number }> {
  const result = await db.guestSession.updateMany({
    where: {
      id: guestId,
      demoGenerationsUsed: { lt: limit },
      expiresAt: { gt: new Date() },
    },
    data: { demoGenerationsUsed: { increment: 1 } },
  });

  if (result.count !== 1) {
    const guest = await db.guestSession
      .findUnique({
        where: { id: guestId },
        select: { demoGenerationsUsed: true },
      })
      .catch(() => null);
    return { granted: false, remaining: Math.max(0, limit - (guest?.demoGenerationsUsed ?? limit)) };
  }

  const guest = await db.guestSession.findUnique({
    where: { id: guestId },
    select: { demoGenerationsUsed: true },
  });
  return { granted: true, remaining: Math.max(0, limit - (guest?.demoGenerationsUsed ?? 0)) };
}
