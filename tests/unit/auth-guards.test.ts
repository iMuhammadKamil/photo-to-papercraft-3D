import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AUTH_CONSTANTS, SYSTEM_SETTING_KEYS } from "@/server/config/constants";
import {
  assertNotInMaintenance,
  requireAdmin,
  requireUser,
} from "@/server/auth/guards";
import {
  ForbiddenError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "@/server/http/errors";

function makeRequestWithCookies(cookies: Record<string, string> = {}): NextRequest {
  const cookieHeader = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new NextRequest("http://localhost:3000/api/protected", {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
  });
}

function makeGuardMockDb(options: {
  sessionUser?: {
    id: string;
    email: string;
    name: string | null;
    role: "USER" | "ADMIN";
    status: "ACTIVE" | "SUSPENDED" | "PENDING_DELETION" | "DELETED";
    emailVerified: boolean;
  } | null;
  guest?: { id: string; demoGenerationsUsed: number } | null;
  maintenanceMode?: boolean;
} = {}) {
  const future = new Date(Date.now() + 60_000);
  return {
    session: {
      findUnique: vi.fn().mockResolvedValue(
        options.sessionUser
          ? { id: "sess-1", expiresAt: future, user: options.sessionUser }
          : null
      ),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
    },
    guestSession: {
      findUnique: vi.fn().mockResolvedValue(
        options.guest
          ? {
              id: options.guest.id,
              demoGenerationsUsed: options.guest.demoGenerationsUsed,
              expiresAt: future,
            }
          : null
      ),
      delete: vi.fn().mockResolvedValue({}),
    },
    systemSetting: {
      findMany: vi.fn().mockResolvedValue(
        options.maintenanceMode === undefined
          ? []
          : [
              {
                key: SYSTEM_SETTING_KEYS.MAINTENANCE_MODE,
                valueJson: options.maintenanceMode,
              },
            ]
      ),
    },
  };
}

describe("Authorization & RBAC Guards", () => {
  it("rejects anonymous requests in requireUser with UnauthorizedError (401)", async () => {
    const db = makeGuardMockDb();
    await expect(
      requireUser(makeRequestWithCookies(), db as never)
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rejects guest-only sessions in requireUser with UnauthorizedError (401)", async () => {
    const db = makeGuardMockDb({
      guest: { id: "guest-1", demoGenerationsUsed: 0 },
    });
    const req = makeRequestWithCookies({
      [AUTH_CONSTANTS.GUEST_SESSION_COOKIE]: "guest-token",
    });
    await expect(requireUser(req, db as never)).rejects.toBeInstanceOf(
      UnauthorizedError
    );
  });

  it("rejects suspended users and lazily revokes their session", async () => {
    const db = makeGuardMockDb({
      sessionUser: {
        id: "u-susp",
        email: "susp@test.local",
        name: null,
        role: "USER",
        status: "SUSPENDED",
        emailVerified: true,
      },
    });
    const req = makeRequestWithCookies({
      [AUTH_CONSTANTS.USER_SESSION_COOKIE]: "susp-token",
    });
    await expect(requireUser(req, db as never)).rejects.toBeInstanceOf(
      UnauthorizedError
    );
    expect(db.session.delete).toHaveBeenCalledTimes(1);
  });

  it("returns the active user in requireUser and blocks non-ADMIN in requireAdmin", async () => {
    const db = makeGuardMockDb({
      sessionUser: {
        id: "u-1",
        email: "user@test.local",
        name: "Kamil",
        role: "USER",
        status: "ACTIVE",
        emailVerified: true,
      },
    });
    const req = makeRequestWithCookies({
      [AUTH_CONSTANTS.USER_SESSION_COOKIE]: "valid-user-token",
    });

    const user = await requireUser(req, db as never);
    expect(user).toMatchObject({ id: "u-1", role: "USER" });

    await expect(requireAdmin(req, db as never)).rejects.toBeInstanceOf(
      ForbiddenError
    );
  });

  it("allows active ADMIN users in requireAdmin", async () => {
    const db = makeGuardMockDb({
      sessionUser: {
        id: "admin-1",
        email: "admin@test.local",
        name: "Admin",
        role: "ADMIN",
        status: "ACTIVE",
        emailVerified: true,
      },
    });
    const req = makeRequestWithCookies({
      [AUTH_CONSTANTS.USER_SESSION_COOKIE]: "valid-admin-token",
    });

    const admin = await requireAdmin(req, db as never);
    expect(admin).toMatchObject({ id: "admin-1", role: "ADMIN" });
  });
});

describe("Maintenance Mode Guard", () => {
  it("allows all callers when maintenance_mode is false", async () => {
    const db = makeGuardMockDb({ maintenanceMode: false });
    await expect(
      assertNotInMaintenance(db as never, { kind: "anonymous" })
    ).resolves.toBeUndefined();
    await expect(
      assertNotInMaintenance(db as never, {
        kind: "guest",
        guest: { id: "g-1", demoGenerationsRemaining: 1 },
      })
    ).resolves.toBeUndefined();
  });

  it("blocks anonymous, guest, and regular users with 503 when maintenance_mode is true", async () => {
    const db = makeGuardMockDb({ maintenanceMode: true });

    await expect(
      assertNotInMaintenance(db as never)
    ).rejects.toBeInstanceOf(ServiceUnavailableError);

    await expect(
      assertNotInMaintenance(db as never, {
        kind: "guest",
        guest: { id: "g-1", demoGenerationsRemaining: 1 },
      })
    ).rejects.toBeInstanceOf(ServiceUnavailableError);

    await expect(
      assertNotInMaintenance(db as never, {
        kind: "user",
        user: {
          id: "u-1",
          email: "user@test.local",
          name: null,
          role: "USER",
          status: "ACTIVE",
          emailVerified: true,
        },
      })
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it("permits ADMIN users even when maintenance_mode is true", async () => {
    const db = makeGuardMockDb({ maintenanceMode: true });
    await expect(
      assertNotInMaintenance(db as never, {
        kind: "user",
        user: {
          id: "admin-1",
          email: "admin@test.local",
          name: "Admin",
          role: "ADMIN",
          status: "ACTIVE",
          emailVerified: true,
        },
      })
    ).resolves.toBeUndefined();
    expect(db.systemSetting.findMany).not.toHaveBeenCalled();
  });
});
