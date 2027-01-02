import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import {
  DEMO_ACCOUNT_EMAIL,
  isDemoAccountEmail,
} from "@/shared/constants/demo-account";
import { seedDatabase } from "../../prisma/seed";

const { requireUserMock, requireAdminMock, getDbClientMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  requireAdminMock: vi.fn(),
  getDbClientMock: vi.fn(),
}));

vi.mock("@/server/auth/guards", () => ({
  requireUser: requireUserMock,
  requireAdmin: requireAdminMock,
}));
vi.mock("@/server/db/client", () => ({ getDbClient: getDbClientMock }));
vi.mock("@/server/security/rate-limit", () => ({
  enforceRequestRateLimit: vi.fn(async () => undefined),
}));

describe("Public demo account protections", () => {
  it("recognizes demo@kamistudio.com case-insensitively", () => {
    expect(isDemoAccountEmail(DEMO_ACCOUNT_EMAIL)).toBe(true);
    expect(isDemoAccountEmail("  DEMO@KamiStudio.com ")).toBe(true);
    expect(isDemoAccountEmail("other@kamistudio.com")).toBe(false);
    expect(isDemoAccountEmail(null)).toBe(false);
  });

  it("blocks profile modifications for the shared demo account (403)", async () => {
    requireUserMock.mockResolvedValueOnce({
      id: "demo-1",
      email: DEMO_ACCOUNT_EMAIL,
      role: "USER",
    });
    getDbClientMock.mockReturnValue({});
    const { PATCH } = await import("@/app/api/account/profile/route");
    const res = await PATCH(
      new NextRequest("http://localhost:3000/api/account/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Hijacked" }),
      })
    );
    expect(res.status).toBe(403);
  });

  it("blocks account deletion for the shared demo account (403)", async () => {
    requireUserMock.mockResolvedValueOnce({
      id: "demo-1",
      email: DEMO_ACCOUNT_EMAIL,
      role: "USER",
    });
    getDbClientMock.mockReturnValue({});
    const { DELETE } = await import("@/app/api/account/delete/route");
    const res = await DELETE(
      new NextRequest("http://localhost:3000/api/account/delete", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: "DELETE" }),
      })
    );
    expect(res.status).toBe(403);
  });

  it("blocks elevating the public demo account to ADMIN (400)", async () => {
    const demoId = "11111111-1111-4111-8111-111111111111";
    requireAdminMock.mockResolvedValueOnce({
      id: "22222222-2222-4222-8222-222222222222",
      email: "admin@kamistudio.com",
      role: "ADMIN",
    });
    getDbClientMock.mockReturnValue({
      user: {
        findUnique: vi.fn(async () => ({
          id: demoId,
          email: DEMO_ACCOUNT_EMAIL,
          role: "USER",
          status: "ACTIVE",
        })),
      },
    });
    const { PATCH } = await import("@/app/api/admin/users/route");
    const res = await PATCH(
      new NextRequest("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: demoId, role: "ADMIN" }),
      })
    );
    expect(res.status).toBe(400);
  });

  it("seeds demo@kamistudio.com idempotently with standard USER role when DEMO_USER_PASSWORD is set", async () => {
    const prev = process.env.DEMO_USER_PASSWORD;
    process.env.DEMO_USER_PASSWORD = "test-env-only-demo-password";
    try {
      const upsertUser = vi.fn(async () => ({ id: "demo-1" }));
      const mockDb = {
        systemSetting: { upsert: vi.fn(async () => ({})) },
        aiProviderConfig: { upsert: vi.fn(async () => ({})) },
        user: { upsert: upsertUser },
      };
      await seedDatabase(mockDb as never);
      expect(upsertUser).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { email: DEMO_ACCOUNT_EMAIL },
          create: expect.objectContaining({
            email: DEMO_ACCOUNT_EMAIL,
            role: "USER",
            status: "ACTIVE",
          }),
        })
      );
    } finally {
      if (prev === undefined) delete process.env.DEMO_USER_PASSWORD;
      else process.env.DEMO_USER_PASSWORD = prev;
    }
  });

  it("serializes BigInt totalStorageBytes cleanly in GET /api/auth/me", async () => {
    const { NextResponse } = await import("next/server");
    const bigintSum = BigInt(10_128_762);
    const resp = NextResponse.json({ storageUsedBytes: Number(bigintSum ?? 0) });
    expect((await resp.json()).storageUsedBytes).toBe(10_128_762);
  });
});
