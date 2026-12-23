import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { POST as analyzeImagePost } from "@/app/api/analyze-image/route";
import { MAX_ANALYZE_IMAGE_BODY_BYTES } from "@/server/http/request-body-limit";

// Hoisted so the mock survives `restoreMocks: true` between tests: the mock
// function reference is stable and its behaviour is re-armed in beforeEach.
const dbMocks = vi.hoisted(() => ({
  checkDatabaseHealth: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    checkDatabaseHealth: dbMocks.checkDatabaseHealth,
  };
});

beforeEach(() => {
  dbMocks.checkDatabaseHealth.mockResolvedValue({
    status: "healthy",
    latencyMs: 3,
  });
});

describe("Next.js 16 Proxy & Route Handlers", () => {
  it("attaches x-request-id and baseline security headers in proxy.ts", () => {
    const req = new NextRequest("http://localhost:3000/");
    const res = proxy(req);

    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(res.headers.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
  });

  it("returns 200 OK from GET /api/health when database probe is healthy", async () => {
    const { GET } = await import("@/app/api/health/route");
    const req = new NextRequest("http://localhost:3000/api/health");
    const res = await GET(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.status).toBe("ok");
    expect(json.data.database.status).toBe("healthy");
  });

  it("preserves existing POST /api/analyze-image preset workflow with zero regression", async () => {
    const req = new NextRequest("http://localhost:3000/api/analyze-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetHint: "corgi", detailLevel: "standard" }),
    });

    const res = await analyzeImagePost(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.subjectName).toBe("Pembroke Welsh Corgi");
    expect(data.source).toBe("preset");
    expect(Array.isArray(data.partsList)).toBe(true);
    expect(data.partsList.length).toBeGreaterThan(0);
  });

  it("rejects malformed image data before calling the provider", async () => {
    const req = new NextRequest("http://localhost:3000/api/analyze-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64: "data:image/png;base64,not-valid-base64!",
        mimeType: "image/png",
        detailLevel: "standard"
      })
    });

    const res = await analyzeImagePost(req);
    expect(res.status).toBe(400);
  });

  it("rejects image MIME mismatches", async () => {
    const req = new NextRequest("http://localhost:3000/api/analyze-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64: "data:image/png;base64," + Buffer.alloc(128, 0).toString("base64"),
        mimeType: "image/jpeg",
        detailLevel: "standard"
      })
    });

    const res = await analyzeImagePost(req);
    expect(res.status).toBe(400);
  });

  it("rejects unsupported detail levels", async () => {
    const req = new NextRequest("http://localhost:3000/api/analyze-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        presetHint: "corgi",
        detailLevel: "extreme"
      })
    });

    const res = await analyzeImagePost(req);
    expect(res.status).toBe(400);
  });

  it("rejects an oversized analyze-image body with 413 while streaming, without Content-Length", async () => {
    const oversized = JSON.stringify({
      imageBase64: "data:image/png;base64," + "A".repeat(MAX_ANALYZE_IMAGE_BODY_BYTES + 1024),
    });
    const req = new NextRequest("http://localhost:3000/api/analyze-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: oversized,
    });

    const res = await analyzeImagePost(req);
    expect(res.status).toBe(413);
  });

  it("does not reject a small analyze-image body just because Content-Length is missing", async () => {
    const req = new NextRequest("http://localhost:3000/api/analyze-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ detailLevel: "standard" }),
    });

    const res = await analyzeImagePost(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe("An image is required.");
  });

  it("adds HSTS in production proxy responses and omits it in non-production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const prodRes = proxy(new NextRequest("http://localhost:3000/"));
    expect(prodRes.headers.get("Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains"
    );
    vi.unstubAllEnvs();

    const devRes = proxy(new NextRequest("http://localhost:3000/"));
    expect(devRes.headers.get("Strict-Transport-Security")).toBeNull();
  });

});
