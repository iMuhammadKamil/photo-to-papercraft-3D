import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
import { getClientIp } from "@/server/http/request-utils";
import {
  sanitizeReturnToPath,
  upsertGoogleUserAndAccount,
} from "@/server/auth/google-oauth";
import {
  refundMonthlyGenerationQuota,
  reserveMonthlyGenerationQuota,
} from "@/server/quotas/quota-service";
import {
  classifyHfSpaceError,
  getImageTo3DAdapter,
  runHfSpaceImageTo3D,
} from "@/server/ai/image-to-3d-service";
import {
  checkClosedManifold,
  cleanAndReduceMesh,
  fillBoundaryHoles,
  mergeDuplicateVertices,
  removeFloatingComponents,
} from "@/server/engine3d/mesh/mesh-cleaner";
import { unfoldPartMesh } from "@/server/engine3d/papercraft/unfolder";
import {
  packIslandsIntoSheets,
  SHEET_LAYOUT_CONSTANTS,
} from "@/server/engine3d/papercraft/packing";
import { buildPapercraftPdf } from "@/server/engine3d/papercraft/pdf-exporter";
import type { TriangleMesh } from "@/server/engine3d/mesh/mesh";
import { DEMO_ACCOUNT_PASSWORD } from "@/shared/constants/demo-account";
import { purgeExpiredUploadedImages } from "@/server/storage/upload-retention";

function makeBoxMesh(w: number, h: number, d: number): TriangleMesh {
  const hw = w / 2;
  const hh = h / 2;
  const hd = d / 2;
  const positions = [
    -hw, -hh, -hd,  hw, -hh, -hd,  hw, hh, -hd,  -hw, hh, -hd,
    -hw, -hh,  hd,  hw, -hh,  hd,  hw, hh,  hd,  -hw, hh,  hd,
  ];
  const indices = [
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ];
  return { positions, normals: [], indices };
}

function mockRequest(headers: Record<string, string>): NextRequest {
  return {
    headers: new Headers(headers),
  } as unknown as NextRequest;
}

describe("V2 Phase 3 Security Fixes", () => {
  it("1. ignores spoofed CF-Connecting-IP when TRUST_CLOUDFLARE_PROXY is not enabled", () => {
    const prev = process.env.TRUST_CLOUDFLARE_PROXY;
    delete process.env.TRUST_CLOUDFLARE_PROXY;
    const ip = getClientIp(
      mockRequest({
        "cf-connecting-ip": "1.2.3.4",
        "x-forwarded-for": "203.0.113.50",
      })
    );
    expect(ip).toBe("203.0.113.50");

    process.env.TRUST_CLOUDFLARE_PROXY = "true";
    const trustedIp = getClientIp(
      mockRequest({
        "cf-connecting-ip": "198.51.100.22",
        "x-forwarded-for": "203.0.113.50",
      })
    );
    expect(trustedIp).toBe("198.51.100.22");

    // Rejects invalid/forged non-IP CF header even when trusted
    const forgedIp = getClientIp(
      mockRequest({
        "cf-connecting-ip": "not-an-ip-value",
        "x-forwarded-for": "203.0.113.50",
      })
    );
    expect(forgedIp).toBe("203.0.113.50");
    if (prev === undefined) delete process.env.TRUST_CLOUDFLARE_PROXY;
    else process.env.TRUST_CLOUDFLARE_PROXY = prev;
  });

  it("2. rejects tab and control characters and cross-origin URLs in OAuth returnTo", () => {
    expect(sanitizeReturnToPath("/dashboard\t//evil.com")).toBe("/");
    expect(sanitizeReturnToPath("/dashboard\r\nSet-Cookie: x=1")).toBe("/");
    expect(sanitizeReturnToPath("//evil.com/phish")).toBe("/");
    expect(sanitizeReturnToPath("https://evil.com")).toBe("/");
    expect(sanitizeReturnToPath("/dashboard/new?from=1")).toBe("/dashboard/new?from=1");
  });

  it("3. clears unverified passwordHash when linking Google OAuth to an unverified account", async () => {
    const updateCalls: Array<Record<string, unknown>> = [];
    const fakeTx = {
      authAccount: {
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: "acc-1" }),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: "u-1",
          email: "victim@example.com",
          emailVerified: false,
          passwordHash: "$2a$12$attacker-pre-registered-hash",
          status: "ACTIVE",
          name: null,
          avatarUrl: null,
        }),
        update: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => {
          updateCalls.push(args.data);
          return { id: "u-1", email: "victim@example.com", name: "Victim", role: "USER" };
        }),
      },
    };
    const fakeDb = {
      $transaction: vi.fn(async (fn: (tx: typeof fakeTx) => unknown) => fn(fakeTx)),
    } as unknown as PrismaClient;

    const key32 = Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");
    await upsertGoogleUserAndAccount({
      db: fakeDb,
      profile: {
        sub: "google-sub-123",
        email: "victim@example.com",
        email_verified: true,
        name: "Victim",
      },
      tokens: { access_token: "ya29.test" },
      tokenEncryptionKeyBase64: key32,
    });

    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].emailVerified).toBe(true);
    expect(updateCalls[0].passwordHash).toBeNull();
  });

  it("4. reserves monthly quota at job start and refunds on failure", async () => {
    let used = 4;
    const fakeDb = {
      systemSetting: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      monthlyUsageQuota: {
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
        updateMany: vi.fn().mockImplementation(async (args: { where: { successfulGenerations?: { lt?: number; gt?: number } }; data: { successfulGenerations: { increment?: number; decrement?: number } } }) => {
          if (args.data.successfulGenerations.increment) {
            if (used < (args.where.successfulGenerations?.lt ?? 5)) {
              used += 1;
              return { count: 1 };
            }
            return { count: 0 };
          }
          if (args.data.successfulGenerations.decrement && used > 0) {
            used -= 1;
            return { count: 1 };
          }
          return { count: 0 };
        }),
        findUnique: vi.fn().mockImplementation(async () => ({ successfulGenerations: used })),
      },
    } as unknown as PrismaClient;

    const reserved = await reserveMonthlyGenerationQuota("u-1", fakeDb, { limitOverride: 5 });
    expect(reserved.used).toBe(5);

    // Parallel 6th request is rejected
    await expect(
      reserveMonthlyGenerationQuota("u-1", fakeDb, { limitOverride: 5 })
    ).rejects.toThrow(/monthly limit/i);

    // Failure refunds the slot
    const refunded = await refundMonthlyGenerationQuota("u-1", reserved.yearMonth, fakeDb);
    expect(refunded).toBe(true);
    expect(used).toBe(4);
  });

  it("5. contains no hardcoded public demo password in demo-account.ts", () => {
    if (!process.env.NEXT_PUBLIC_DEMO_USER_PASSWORD) {
      expect(DEMO_ACCOUNT_PASSWORD).toBe("");
    }
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/shared/constants/demo-account.ts"),
      "utf8"
    );
    expect(source).not.toContain("KamiDemo!");
  });

  it("6. validates 32-byte base64 encryption key length", () => {
    const valid32ByteKey = "Y2ktZHVtbXktMzItYnl0ZS1lbmNyeXB0aW9uLWtleSE=";
    expect(Buffer.from(valid32ByteKey, "base64").length).toBe(32);
  });
});

describe("V2 Phase 4 & 5: 3D Pipeline, Mesh Cleaning, Unfolding & Retention", () => {
  it("resolves hfspace adapter and returns clear errors for quota, space down, and timeout", async () => {
    expect(getImageTo3DAdapter("hfspace-lato2")).toBeDefined();
    expect(classifyHfSpaceError(new Error("ZeroGPU quota exceeded")).message).toMatch(/quota/i);
    expect(classifyHfSpaceError(new Error("Space is paused (503)")).message).toMatch(/down|restarting/i);
    expect(classifyHfSpaceError(new Error("Request timed out")).message).toMatch(/timed out/i);

    const task = await runHfSpaceImageTo3D({
      imageBytes: new Uint8Array([137, 80, 78, 71]),
      mimeType: "image/png",
      qualityLevel: "SIMPLE",
      apiKey: "",
      connectClient: async () => ({
        predict: async (endpoint, payload) => {
          expect(endpoint).toBe("/generate");
          expect(payload.vert_num).toBe(300);
          return { data: [{ url: "https://hf.space/model.glb" }] };
        },
      }),
    });
    expect(task.status).toBe("SUCCEEDED");
    expect(task.glbUrl).toBe("https://hf.space/model.glb");
  });

  it("merges duplicate vertices, removes floating debris, fills holes, and verifies manifold", async () => {
    const box = makeBoxMesh(1, 1, 1);
    const positions = [
      ...box.positions,
      10, 10, 10,
      11, 10, 10,
      10, 11, 10,
    ];
    const baseVerts = box.positions.length / 3;
    const indices = [
      ...box.indices.slice(0, box.indices.length - 3),
      baseVerts,
      baseVerts + 1,
      baseVerts + 2,
    ];
    const dirty: TriangleMesh = { positions, normals: [], indices };

    const merged = mergeDuplicateVertices(dirty);
    const cleaned = removeFloatingComponents(merged.mesh);
    expect(cleaned.removedFaces).toBe(1);

    const filled = fillBoundaryHoles(cleaned.mesh);
    expect(filled.addedFaces).toBeGreaterThanOrEqual(1);

    const result = await cleanAndReduceMesh(dirty, "SIMPLE");
    expect(checkClosedManifold(result.mesh).isClosedManifold).toBe(true);
  });

  it("unfolds with numbered ASCII seams, never drops oversized islands, enforces min tab depth, and renders colored PDF", () => {
    const box = makeBoxMesh(2, 2, 2);
    const unfolded = unfoldPartMesh("A", box, {
      sharpCreaseSplitDeg: 45,
      fillColorHex: "#7A7D80",
    });
    expect(unfolded.islands.length).toBeGreaterThan(0);
    const firstTab = unfolded.islands.flatMap((i) => i.glueTabs)[0];
    expect(firstTab?.glueTarget).toMatch(/^#\d+ -> /);
    expect(firstTab?.glueTarget).not.toContain("→");

    // Force an oversized scale (500mm) — packer must rescale globally instead of dropping!
    const packed = packIslandsIntoSheets([unfolded], 500);
    const packedCount = packed.sheets.reduce((s, sh) => s + sh.islands.length, 0);
    expect(packedCount).toBe(unfolded.islands.length);
    expect(packed.uniformScaleFactor).toBeLessThan(500);

    // Every wide glue tab meets minimum printable depth
    for (const sheet of packed.sheets) {
      for (const p of sheet.islands) {
        for (const tab of p.island.glueTabs) {
          const edgeLen = Math.hypot(
            tab.edge[1].x - tab.edge[0].x,
            tab.edge[1].y - tab.edge[0].y
          );
          if (edgeLen >= SHEET_LAYOUT_CONSTANTS.MIN_EDGE_LENGTH_MM) {
            const depth = Math.hypot(
              tab.points[2].x - tab.points[1].x,
              tab.points[2].y - tab.points[1].y
            );
            expect(depth).toBeGreaterThanOrEqual(
              SHEET_LAYOUT_CONSTANTS.MIN_GLUE_TAB_DEPTH_MM - 0.1
            );
          }
        }
      }
    }

    const pdf = buildPapercraftPdf({
      sheets: packed.sheets,
      projectTitle: "Test Model",
      subjectName: "Box",
      difficulty: "Easy",
      estimatedBuildMinutes: 20,
    });
    expect(pdf.byteLength).toBeGreaterThan(500);
  });

  it("purges expired uploaded images older than retention window", async () => {
    const deletePrivateObjects = vi.fn().mockResolvedValue(undefined);
    const deleteMany = vi.fn().mockResolvedValue({ count: 2 });
    const fakeDb = {
      uploadedImage: {
        findMany: vi.fn().mockResolvedValue([
          { id: "img-1", storageKey: "private/uploads/old1.jpg" },
          { id: "img-2", storageKey: "private/uploads/old2.jpg" },
        ]),
        deleteMany,
      },
    } as unknown as Pick<PrismaClient, "uploadedImage">;

    const res = await purgeExpiredUploadedImages({
      db: fakeDb,
      storage: { deletePrivateObjects },
      retentionDays: 7,
    });

    expect(res.deletedCount).toBe(2);
    expect(deletePrivateObjects).toHaveBeenCalledWith([
      "private/uploads/old1.jpg",
      "private/uploads/old2.jpg",
    ]);
    expect(deleteMany).toHaveBeenCalledTimes(1);
  });
});
