import { loadEnvConfig } from "@next/env";
import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { getDbClient } from "@/server/db/client";
import { hashPassword } from "@/server/auth/password";
import {
  createUserSession,
  resolveUserSession,
  revokeUserSession,
} from "@/server/auth/session-service";
import {
  createGuestSession,
  resolveGuestSession,
  consumeGuestDemoGeneration,
} from "@/server/auth/guest-service";
import { getEffectiveSystemSettings } from "@/server/repositories/system-settings.repo";

loadEnvConfig(process.cwd());

const db = getDbClient();
const runId = crypto.randomUUID().slice(0, 8);
const createdUserIds: string[] = [];
const createdGuestIds: string[] = [];

afterAll(async () => {
  await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await db.guestSession.deleteMany({ where: { id: { in: createdGuestIds } } });
  await db.$disconnect();
});

describe("Live PostgreSQL 16 Auth Integration", () => {
  it("registers, resolves, and revokes a user session end-to-end", async () => {
    const user = await db.user.create({
      data: {
        email: `phase2a-${runId}@test.local`,
        passwordHash: await hashPassword("live-db-password"),
      },
      select: { id: true, email: true },
    });
    createdUserIds.push(user.id);

    const { token } = await createUserSession(db, user.id, {
      ipAddress: "127.0.0.1",
      userAgent: "vitest",
    });

    const resolved = await resolveUserSession(db, token);
    expect(resolved).toMatchObject({ id: user.id, email: user.email, status: "ACTIVE" });

    expect(await revokeUserSession(db, token)).toBe(true);
    expect(await resolveUserSession(db, token)).toBeNull();
    expect(await revokeUserSession(db, token)).toBe(false);
  });

  it("rejects wrong passwords via bcrypt compare", async () => {
    const { verifyPassword } = await import("@/server/auth/password");
    const hash = await hashPassword("right-password");
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
    expect(await verifyPassword("right-password", hash)).toBe(true);
  });

  it("enforces the one-free-generation guest limit atomically against live settings", async () => {
    const { guestDemoLimit } = await getEffectiveSystemSettings(db);
    expect(guestDemoLimit).toBe(1);

    const guest = await createGuestSession(db, {});
    createdGuestIds.push(guest.guestId);

    const first = await consumeGuestDemoGeneration(db, guest.guestId, guestDemoLimit);
    expect(first).toEqual({ granted: true, remaining: 0 });

    const second = await consumeGuestDemoGeneration(db, guest.guestId, guestDemoLimit);
    expect(second.granted).toBe(false);

    const persisted = await db.guestSession.findUnique({
      where: { id: guest.guestId },
      select: { demoGenerationsUsed: true },
    });
    expect(persisted?.demoGenerationsUsed).toBe(1);
  });

  it("lazily deletes expired guest sessions on resolution", async () => {
    const guest = await createGuestSession(db, {});
    createdGuestIds.push(guest.guestId);
    await db.guestSession.update({
      where: { id: guest.guestId },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    expect(await resolveGuestSession(db, guest.token)).toBeNull();
    const gone = await db.guestSession.findUnique({ where: { id: guest.guestId } });
    expect(gone).toBeNull();
  });
});
