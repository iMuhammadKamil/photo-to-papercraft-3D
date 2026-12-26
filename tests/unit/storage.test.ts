import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnvConfigurationError, parseServerEnv } from "@/server/config/env";
import {
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from "@/server/http/errors";
import {
  presignS3GetUrl,
  signS3Request,
  type S3CredentialsConfig,
} from "@/server/storage/s3-sigv4";
import {
  LocalDevPrivateStorageAdapter,
  R2PrivateStorageAdapter,
  SupabasePrivateStorageAdapter,
  assertProjectOwnerMutationAccess,
  assertProjectReadAccess,
  assertSafePrivateStorageKey,
  assertSafePrivateStoragePrefix,
  createStorageService,
} from "@/server/storage/storage-service";

const SAMPLE_R2_CONFIG: S3CredentialsConfig = {
  endpoint: "https://acct123.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "kami-papercraft-private",
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};

const VALID_ENC_KEY = crypto.randomBytes(32).toString("base64");
const tempDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("AWS Signature V4 Signing & Presigning (s3-sigv4.ts)", () => {
  it("produces deterministic AWS4-HMAC-SHA256 headers for R2 requests", () => {
    const fixedNow = new Date("2026-12-16T12:00:00Z");
    const signedA = signS3Request({
      config: SAMPLE_R2_CONFIG,
      method: "PUT",
      objectKey: "private/projects/u-1/p-1/model.glb",
      headers: { "Content-Type": "model/gltf-binary" },
      payloadHashHex: "a".repeat(64),
      now: fixedNow,
    });
    const signedB = signS3Request({
      config: SAMPLE_R2_CONFIG,
      method: "PUT",
      objectKey: "private/projects/u-1/p-1/model.glb",
      headers: { "content-type": "model/gltf-binary" },
      payloadHashHex: "a".repeat(64),
      now: fixedNow,
    });

    expect(signedA.url).toBe(
      "https://acct123.r2.cloudflarestorage.com/kami-papercraft-private/private/projects/u-1/p-1/model.glb"
    );
    expect(signedA.headers.authorization).toBe(signedB.headers.authorization);
    expect(signedA.headers.authorization).toContain(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261216/auto/s3/aws4_request"
    );
    expect(signedA.headers["x-amz-date"]).toBe("20261216T120000Z");
  });

  it("clamps presigned GET URL TTL strictly between 60 and 300 seconds", () => {
    const fixedNow = new Date("2026-12-16T12:00:00Z");

    const shortTtl = presignS3GetUrl({
      config: SAMPLE_R2_CONFIG,
      objectKey: "private/projects/u-1/p-1/sheets.pdf",
      expiresInSeconds: 5,
      downloadFileName: "corgi-sheets.pdf",
      now: fixedNow,
    });
    const shortUrl = new URL(shortTtl.url);
    expect(shortUrl.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(shortUrl.searchParams.get("response-content-disposition")).toContain(
      'filename="corgi-sheets.pdf"'
    );
    expect(shortUrl.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);

    const longTtl = presignS3GetUrl({
      config: SAMPLE_R2_CONFIG,
      objectKey: "private/projects/u-1/p-1/sheets.pdf",
      expiresInSeconds: 99_999,
      now: fixedNow,
    });
    expect(new URL(longTtl.url).searchParams.get("X-Amz-Expires")).toBe("300");
  });
});

describe("Path-Traversal & Key Namespace Protection", () => {
  it("accepts clean private/* keys and rejects traversal, public, or hidden segments", () => {
    expect(
      assertSafePrivateStorageKey("private/uploads/u-1/job-2/original.png")
    ).toBe("private/uploads/u-1/job-2/original.png");
    expect(assertSafePrivateStoragePrefix("private/projects/u-1")).toBe(
      "private/projects/u-1/"
    );

    const maliciousKeys = [
      "../etc/passwd",
      "private/../../secret.env",
      "private/uploads/..hidden/file.png",
      "private/uploads/.dotfile",
      "private/uploads//double.png",
      "private\\uploads\\win.png",
      "public/uploads/u-1/img.png",
      "private/uploads/dir/",
    ];
    for (const bad of maliciousKeys) {
      expect(() => assertSafePrivateStorageKey(bad)).toThrow(ValidationError);
    }

    expect(() => assertSafePrivateStoragePrefix("private/../escape")).toThrow(
      ValidationError
    );
  });
});

describe("Production R2 Fail-Safe & Env Validation", () => {
  it("rejects partial R2 credentials in parseServerEnv across all environments", () => {
    expect(() =>
      parseServerEnv({
        NODE_ENV: "development",
        DATABASE_URL: "postgresql://u:p@localhost:5432/kami",
        STORAGE_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
        // Missing STORAGE_ACCESS_KEY_ID & STORAGE_SECRET_ACCESS_KEY
      })
    ).toThrow(EnvConfigurationError);
  });

  it("fails safely with 503 in production when R2 credentials are missing (never falls back to local disk)", () => {
    const prodEnvWithoutR2 = parseServerEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@ep-pooler.neon.tech/kami",
      SERVER_ENCRYPTION_KEY: VALID_ENC_KEY,
      AUTH_SECRET: "prod-auth-secret-0123456789-0123456789",
      RATE_LIMIT_SALT: "production-salt-1234",
    });

    expect(() => createStorageService(prodEnvWithoutR2)).toThrow(
      ServiceUnavailableError
    );

    vi.stubEnv("NODE_ENV", "production");
    expect(() => new LocalDevPrivateStorageAdapter()).toThrow(
      ServiceUnavailableError
    );
  });

  it("selects R2PrivateStorageAdapter in production when full R2 credentials are provided", () => {
    const prodEnvWithR2 = parseServerEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://u:p@ep-pooler.neon.tech/kami",
      SERVER_ENCRYPTION_KEY: VALID_ENC_KEY,
      AUTH_SECRET: "prod-auth-secret-0123456789-0123456789",
      RATE_LIMIT_SALT: "production-salt-1234",
      R2_ACCOUNT_ID: "acct123",
      STORAGE_BUCKET_NAME: "kami-papercraft-private",
      STORAGE_ACCESS_KEY_ID: "access-id",
      STORAGE_SECRET_ACCESS_KEY: "secret-key",
    });

    const storage = createStorageService(prodEnvWithR2);
    expect(storage.backend).toBe("r2");
  });
});

describe("R2 Adapter & Local Dev Fallback Adapter Operations", () => {
  it("puts, gets, signs download URLs, and deletes paginated prefixes via R2PrivateStorageAdapter", async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method });

      if (init?.method === "PUT") {
        return new Response("", { status: 200 });
      }
      if (init?.method === "GET" && url.includes("list-type=2")) {
        if (!url.includes("continuation-token=")) {
          return new Response(
            `<?xml version="1.0" encoding="UTF-8"?>
             <ListBucketResult>
               <IsTruncated>true</IsTruncated>
               <NextContinuationToken>tok-page-2</NextContinuationToken>
               <Contents><Key>private/projects/u-1/p-1/model.glb</Key></Contents>
             </ListBucketResult>`,
            { status: 200 }
          );
        }
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
           <ListBucketResult>
             <IsTruncated>false</IsTruncated>
             <Contents><Key>private/projects/u-1/p-1/papercraft-sheets-a4.pdf</Key></Contents>
           </ListBucketResult>`,
          { status: 200 }
        );
      }
      if (init?.method === "GET") {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { "content-type": "model/gltf-binary" },
        });
      }
      if (init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response("unexpected", { status: 500 });
    });

    const r2 = new R2PrivateStorageAdapter(SAMPLE_R2_CONFIG, mockFetch as never);

    const putRes = await r2.putPrivateObject({
      key: "private/projects/u-1/p-1/model.glb",
      body: new Uint8Array([1, 2, 3, 4]),
      contentType: "model/gltf-binary",
    });
    expect(putRes.sizeBytes).toBe(4);

    const got = await r2.getPrivateObject("private/projects/u-1/p-1/model.glb");
    expect(got.contentType).toBe("model/gltf-binary");
    expect([...got.body]).toEqual([1, 2, 3, 4]);

    const signed = await r2.getSignedDownloadUrl({
      key: "private/projects/u-1/p-1/model.glb",
      expiresInSeconds: 180,
      downloadFileName: "model.glb",
    });
    expect(signed.mode).toBe("r2-presigned");
    expect(signed.url).toContain("X-Amz-Signature=");

    const delRes = await r2.deleteObjectsByPrefix("private/projects/u-1");
    expect(delRes.deletedCount).toBe(2);
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(2);
  });

  it("performs isolated CRUD, prefix purge, and signed download URLs in LocalDevPrivateStorageAdapter", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "kami-storage-"));
    tempDirs.push(tmpRoot);

    const local = new LocalDevPrivateStorageAdapter({
      rootDir: tmpRoot,
      appOrigin: "http://localhost:3000",
      signingSecret: "test-local-secret",
    });

    await local.putPrivateObject({
      key: "private/uploads/u-1/j-1/photo.png",
      body: new Uint8Array([137, 80, 78, 71]),
      contentType: "image/png",
    });
    await local.putPrivateObject({
      key: "private/uploads/u-1/j-2/photo2.webp",
      body: new Uint8Array([82, 73, 70, 70]),
      contentType: "image/webp",
    });

    const fetched = await local.getPrivateObject(
      "private/uploads/u-1/j-1/photo.png"
    );
    expect(fetched.contentType).toBe("image/png");
    expect([...fetched.body]).toEqual([137, 80, 78, 71]);

    const signed = await local.getSignedDownloadUrl({
      key: "private/uploads/u-1/j-1/photo.png",
      expiresInSeconds: 120,
      downloadFileName: "photo.png",
    });
    expect(signed.mode).toBe("local-signed");
    expect(signed.url).toContain("sig=");

    const purged = await local.deleteObjectsByPrefix("private/uploads/u-1");
    expect(purged.deletedCount).toBe(2);

    await expect(
      local.getPrivateObject("private/uploads/u-1/j-1/photo.png")
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("supports SupabasePrivateStorageAdapter (put, get, signed URL, prefix delete) and selects it in production", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (url.includes("/object/sign/")) {
        return new Response(
          JSON.stringify({ signedURL: "/object/sign/kami-papercraft-private/private/u/a.glb?token=abc" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("/object/list/")) {
        return new Response(JSON.stringify([{ name: "a.glb", id: "file-1" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (method === "GET") {
        return new Response(new Uint8Array([103, 108, 84, 70]), {
          status: 200,
          headers: { "content-type": "model/gltf-binary" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const prodEnv = parseServerEnv({
      NODE_ENV: "production",
      APP_URL: "https://example.com",
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      AUTH_SECRET: "a".repeat(32),
      SERVER_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
      SUPABASE_URL: "https://proj.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "s".repeat(40),
    });
    const storage = createStorageService(prodEnv, { fetchImpl });
    expect(storage).toBeInstanceOf(SupabasePrivateStorageAdapter);
    expect(storage.backend).toBe("supabase");

    await storage.putPrivateObject({
      key: "private/u/a.glb",
      body: new Uint8Array([103, 108, 84, 70]),
      contentType: "model/gltf-binary",
    });
    const got = await storage.getPrivateObject("private/u/a.glb");
    expect(got.sizeBytes).toBe(4);
    const signed = await storage.getSignedDownloadUrl({
      key: "private/u/a.glb",
      downloadFileName: "model.glb",
    });
    expect(signed.mode).toBe("supabase-signed");
    expect(signed.url).toContain("https://proj.supabase.co/storage/v1/object/sign/");
    expect(signed.url).toContain("download=model.glb");
    const del = await storage.deleteObjectsByPrefix("private/u");
    expect(del.deletedCount).toBe(1);
    expect(calls.length).toBe(5);
  });
});

describe("Private Project Ownership & Admin Read-Only ACLs (§16.4 & §17.1)", () => {
  const project = { userId: "owner-1", isPrivate: true };

  it("denies anonymous and guest callers on private projects with 401", () => {
    expect(() =>
      assertProjectReadAccess(project, { kind: "anonymous" })
    ).toThrow(UnauthorizedError);
    expect(() =>
      assertProjectReadAccess(project, {
        kind: "guest",
        guest: { id: "g-1", demoGenerationsRemaining: 1 },
      })
    ).toThrow(UnauthorizedError);
  });

  it("denies non-owner regular users with 403 and grants owner full access", () => {
    expect(() =>
      assertProjectReadAccess(project, {
        kind: "user",
        user: {
          id: "intruder-2",
          email: "other@test.local",
          name: null,
          role: "USER",
          status: "ACTIVE",
          emailVerified: true,
        },
      })
    ).toThrow(ForbiddenError);

    const ownerAuth = {
      kind: "user" as const,
      user: {
        id: "owner-1",
        email: "owner@test.local",
        name: null,
        role: "USER",
        status: "ACTIVE",
        emailVerified: true,
      },
    };
    expect(assertProjectReadAccess(project, ownerAuth)).toEqual({
      accessMode: "owner",
    });
    expect(() =>
      assertProjectOwnerMutationAccess(project, ownerAuth)
    ).not.toThrow();
  });

  it("grants ADMIN read-only troubleshooting access but blocks ADMIN project mutation/deletion (§16.4)", () => {
    const adminAuth = {
      kind: "user" as const,
      user: {
        id: "admin-1",
        email: "admin@test.local",
        name: "Admin",
        role: "ADMIN",
        status: "ACTIVE",
        emailVerified: true,
      },
    };

    expect(assertProjectReadAccess(project, adminAuth)).toEqual({
      accessMode: "admin-readonly",
    });
    expect(() =>
      assertProjectOwnerMutationAccess(project, adminAuth)
    ).toThrow(ForbiddenError);
  });
});
