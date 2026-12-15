import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { STORAGE_FULL_MESSAGE } from "@/server/config/constants";
import { withApiHandler } from "@/server/http/api-handler";
import { apiSuccess } from "@/server/http/api-response";
import {
  StorageFullError,
  UnauthorizedError,
  UnsupportedImageError,
} from "@/server/http/errors";
import {
  buildInitialJobStages,
  isEligibleTransientProviderFailure,
} from "@/server/jobs/contracts";
import { decryptSecret, encryptSecret } from "@/server/security/crypto";
import { validateUploadedImageBuffer } from "@/server/security/file-validator";
import {
  clearRateLimitBucketsForTests,
  enforceRateLimit,
} from "@/server/security/rate-limit";

describe("HTTP Error Envelope & Route Wrapper", () => {
  it("formats success responses with correlation x-request-id", async () => {
    const handler = withApiHandler(async (_req, ctx) =>
      apiSuccess({ ok: true }, { requestId: ctx.requestId })
    );
    const req = new NextRequest("http://localhost:3000/api/test", {
      headers: { "x-request-id": "req-custom-123" },
    });

    const res = await handler(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBe("req-custom-123");
    expect(json.success).toBe(true);
    expect(json.data).toEqual({ ok: true });
    expect(json.meta.requestId).toBe("req-custom-123");
  });

  it("maps StorageFullError to exact Master Plan Section 10.3 message (409)", async () => {
    const handler = withApiHandler(async () => {
      throw new StorageFullError();
    });
    const res = await handler(new NextRequest("http://localhost:3000/api/test"));
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.success).toBe(false);
    expect(json.error.code).toBe("STORAGE_FULL");
    expect(json.error.message).toBe(STORAGE_FULL_MESSAGE);
    expect(json.error.retryable).toBe(false);
  });

  it("maps UnauthorizedError (401), UnsupportedImageError (422), and masks unexpected 500 details", async () => {
    const authHandler = withApiHandler(async () => {
      throw new UnauthorizedError();
    });
    expect(
      (await authHandler(new NextRequest("http://localhost:3000/api/a"))).status
    ).toBe(401);

    const imgHandler = withApiHandler(async () => {
      throw new UnsupportedImageError("Image is completely dark and blurry.");
    });
    const imgRes = await imgHandler(
      new NextRequest("http://localhost:3000/api/b")
    );
    expect(imgRes.status).toBe(422);

    const crashHandler = withApiHandler(async () => {
      throw new Error("SELECT * FROM users leaked_secret_token");
    });
    const crashRes = await crashHandler(
      new NextRequest("http://localhost:3000/api/c")
    );
    const crashJson = await crashRes.json();
    expect(crashRes.status).toBe(500);
    expect(JSON.stringify(crashJson)).not.toContain("leaked_secret_token");
  });
});

describe("AES-256-GCM Server Secret Encryption", () => {
  const key = crypto.randomBytes(32).toString("base64");

  it("encrypts and decrypts secrets and rejects tampered ciphertext", () => {
    const cipher = encryptSecret("provider-live-key-example", key);
    expect(cipher).not.toContain("provider-live-key-example");
    expect(decryptSecret(cipher, key)).toBe("provider-live-key-example");

    const parts = cipher.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${Buffer.from("tampered").toString("base64")}`;
    expect(() => decryptSecret(tampered, key)).toThrow();
  });
});

describe("Image Magic-Byte File Validator", () => {
  it("accepts valid PNG, JPEG, and WebP headers and rejects disguised SVG/EXE buffers", () => {
    const png = new Uint8Array(256);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    expect(validateUploadedImageBuffer(png, "image/png").detectedMimeType).toBe(
      "image/png"
    );

    const jpeg = new Uint8Array(256);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0], 0);
    expect(
      validateUploadedImageBuffer(jpeg, "image/jpeg").detectedMimeType
    ).toBe("image/jpeg");

    const webp = new Uint8Array(256);
    webp.set(
      [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
      0
    );
    expect(
      validateUploadedImageBuffer(webp, "image/webp").detectedMimeType
    ).toBe("image/webp");

    // Spoofed SVG renamed to .png
    const fakeSvg = new TextEncoder().encode(
      "<svg onload='alert(1)'></svg>".repeat(10)
    );
    expect(() => validateUploadedImageBuffer(fakeSvg, "image/png")).toThrow(
      /Unsupported file format/
    );

    // Mismatched declared MIME
    expect(() => validateUploadedImageBuffer(png, "image/jpeg")).toThrow(
      /does not match declared MIME/
    );
  });
});

describe("Sliding-Window Rate Limiter & Job Contracts", () => {
  beforeEach(() => {
    clearRateLimitBucketsForTests();
  });

  it("allows requests within window and throws RateLimitError with Retry-After when exceeded", async () => {
    const rule = { bucket: "test-upload", limit: 2, windowMs: 30_000 };
    expect(enforceRateLimit("127.0.0.1", rule, "salt", 1000).remaining).toBe(1);
    expect(enforceRateLimit("127.0.0.1", rule, "salt", 2000).remaining).toBe(0);

    const blockedHandler = withApiHandler(async () => {
      enforceRateLimit("127.0.0.1", rule, "salt", 3000);
      return apiSuccess({ ok: true });
    });
    const res = await blockedHandler(
      new NextRequest("http://localhost:3000/api/upload")
    );
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBe(28);
  });

  it("enforces Master Plan Section 4.2 provider failover eligibility & 9-stage init", () => {
    expect(buildInitialJobStages()).toHaveLength(9);
    expect(isEligibleTransientProviderFailure(401)).toBe(false);
    expect(isEligibleTransientProviderFailure(402)).toBe(false);
    expect(isEligibleTransientProviderFailure(403)).toBe(false);
    expect(isEligibleTransientProviderFailure(422)).toBe(false);
    expect(isEligibleTransientProviderFailure(503)).toBe(true);
    expect(isEligibleTransientProviderFailure(429)).toBe(true);
    expect(isEligibleTransientProviderFailure(undefined)).toBe(true);
  });
});
