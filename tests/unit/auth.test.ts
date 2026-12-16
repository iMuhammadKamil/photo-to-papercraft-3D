import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import { NextRequest, type NextResponse } from "next/server";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { resetServerEnvCacheForTests } from "@/server/config/env";
import { hashSessionToken, generateSessionToken } from "@/server/auth/tokens";
import { clearRateLimitBucketsForTests } from "@/server/security/rate-limit";
import {
  resolveUserSession,
  revokeUserSession,
} from "@/server/auth/session-service";
import { consumeGuestDemoGeneration } from "@/server/auth/guest-service";

const { getDbClientMock } = vi.hoisted(() => ({ getDbClientMock: vi.fn() }));
vi.mock("@/server/db/client", () => ({ getDbClient: getDbClientMock }));

function makeMockDb(overrides: Record<string, unknown> = {}) {
  return {
    session: {
      findUnique: vi.fn(),
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    ...overrides,
  };
}

function makeJsonRequest(
  url: string,
  body: unknown,
  ip = "203.0.113.9"
): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
  });
}

beforeAll(() => {
  vi.stubEnv(
    "DATABASE_URL",
    "postgresql://kami_user:pw@localhost:5432/kami_studio?schema=public"
  );
  resetServerEnvCacheForTests();
});

beforeEach(() => {
  clearRateLimitBucketsForTests();
});

describe("Password Hashing (bcryptjs)", () => {
  it("round-trips a password and rejects a wrong one", async () => {
    const { hashPassword, verifyPassword } = await import("@/server/auth/password");
    const hash = await hashPassword("correct horse battery");
    expect(hash).not.toContain("correct horse battery");
    expect(hash.startsWith("$2")).toBe(true);
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("wrong password", hash)).toBe(false);
  });
});

describe("Session Tokens", () => {
  it("generates unique 256-bit tokens whose hash matches SHA-256", () => {
    const a = generateSessionToken();
    const token = generateSessionToken();
    expect(token).not.toBe(a);
    expect(hashSessionToken(token)).toBe(
      crypto.createHash("sha256").update(token).digest("hex")
    );
    expect(hashSessionToken(token)).toHaveLength(64);
  });
});

describe("User Session Lifecycle", () => {
  it("resolves an active session, touches lastAccessedAt, and returns the user", async () => {
    const db = makeMockDb();
    db.session.findUnique.mockResolvedValue({
      id: "sess-1",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "u-1",
        email: "user@test.local",
        name: "Kamil",
        role: "USER",
        status: "ACTIVE",
        emailVerified: false,
      },
    });

    const user = await resolveUserSession(db as never, "token-value");
    expect(user).toMatchObject({ id: "u-1", status: "ACTIVE" });
    expect(db.session.update).toHaveBeenCalledWith({
      where: { id: "sess-1" },
      data: { lastAccessedAt: expect.any(Date) },
    });
    expect(db.session.delete).not.toHaveBeenCalled();
  });

  it("lazily revokes expired sessions and non-ACTIVE users", async () => {
    const db = makeMockDb();
    db.session.findUnique
      .mockResolvedValueOnce({
        id: "sess-2",
        expiresAt: new Date(Date.now() - 1_000),
        user: { id: "u-2", status: "ACTIVE" },
      })
      .mockResolvedValueOnce({
        id: "sess-3",
        expiresAt: new Date(Date.now() + 60_000),
        user: { id: "u-3", status: "SUSPENDED" },
      });

    expect(await resolveUserSession(db as never, "expired-token")).toBeNull();
    expect(await resolveUserSession(db as never, "suspended-token")).toBeNull();
    expect(db.session.delete).toHaveBeenCalledTimes(2);
  });

  it("revokes sessions on logout via deleteMany", async () => {
    const db = makeMockDb();
    db.session.deleteMany.mockResolvedValueOnce({ count: 1 });
    expect(await revokeUserSession(db as never, "logout-token")).toBe(true);
    db.session.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await revokeUserSession(db as never, "unknown-token")).toBe(false);
  });
});

describe("Atomic Guest Demo Limit", () => {
  it("grants the first generation and reports zero remaining", async () => {
    const db = { guestSession: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue({ demoGenerationsUsed: 1 }),
    } };
    const result = await consumeGuestDemoGeneration(db as never, "g-1", 1);
    expect(result).toEqual({ granted: true, remaining: 0 });
    expect(db.guestSession.updateMany).toHaveBeenCalledWith({
      where: {
        id: "g-1",
        demoGenerationsUsed: { lt: 1 },
        expiresAt: { gt: expect.any(Date) },
      },
      data: { demoGenerationsUsed: { increment: 1 } },
    });
  });

  it("denies once the limit is reached without incrementing", async () => {
    const db = { guestSession: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      findUnique: vi.fn().mockResolvedValue({ demoGenerationsUsed: 1 }),
    } };
    const result = await consumeGuestDemoGeneration(db as never, "g-1", 1);
    expect(result).toEqual({ granted: false, remaining: 0 });
  });
});

describe("Auth Route Handlers", () => {
  it("registers a new user with 201 and sets an httpOnly session cookie", async () => {
    const db = makeMockDb();
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue({
      id: "u-new",
      email: "new@test.local",
      name: null,
      role: "USER",
    });
    getDbClientMock.mockReturnValue(db);

    const { POST } = await import("@/app/api/auth/register/route");
    const response = (await POST(
      makeJsonRequest("http://localhost:3000/api/auth/register", {
        email: "New@Test.local",
        password: "super-secret-8",
      })
    )) as NextResponse;
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data.user).toMatchObject({ email: "new@test.local", role: "USER" });
    const cookie = response.cookies.get(AUTH_CONSTANTS.USER_SESSION_COOKIE);
    expect(cookie).toBeDefined();
    expect(cookie!.httpOnly).toBe(true);
    expect(db.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: "new@test.local" }),
      })
    );
  });

  it("rejects duplicate email with 409 CONFLICT", async () => {
    const db = makeMockDb();
    db.user.findUnique.mockResolvedValue({ id: "u-exists" });
    getDbClientMock.mockReturnValue(db);

    const { POST } = await import("@/app/api/auth/register/route");
    const response = await POST(
      makeJsonRequest("http://localhost:3000/api/auth/register", {
        email: "exists@test.local",
        password: "super-secret-8",
      })
    );
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("CONFLICT");
  });

  it("returns uniform 401 INVALID_CREDENTIALS for unknown email (no enumeration)", async () => {
    const db = makeMockDb();
    db.user.findUnique.mockResolvedValue(null);
    getDbClientMock.mockReturnValue(db);

    const { POST } = await import("@/app/api/auth/login/route");
    const response = await POST(
      makeJsonRequest("http://localhost:3000/api/auth/login", {
        email: "ghost@test.local",
        password: "whatever-1",
      })
    );
    const body = await response.json();
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("INVALID_CREDENTIALS");
  });

  it("rejects malformed payloads with 400 VALIDATION_ERROR", async () => {
    getDbClientMock.mockReturnValue(makeMockDb());

    const { POST } = await import("@/app/api/auth/register/route");
    const response = await POST(
      makeJsonRequest("http://localhost:3000/api/auth/register", {
        email: "not-an-email",
        password: "short",
      })
    );
    const body = await response.json();
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });
});
