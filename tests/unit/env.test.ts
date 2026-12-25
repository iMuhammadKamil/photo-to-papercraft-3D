import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  describeEncryptionKeyProblem,
  EnvConfigurationError,
  parseServerEnv,
} from "@/server/config/env";
import {
  generationStageNumberSchema,
  paginationQuerySchema,
  qualityLevelSchema,
} from "@/shared/schemas/common.schema";
import { GENERATION_STAGES } from "@/shared/types/domain";

describe("Server Environment Validator (env.ts)", () => {
  const validKey32 = crypto.randomBytes(32).toString("base64");
  const validAuthSecret = crypto.randomBytes(32).toString("base64");

  it("parses valid local development config and falls back DIRECT_DATABASE_URL to DATABASE_URL", () => {
    const env = parseServerEnv({
      NODE_ENV: "development",
      DATABASE_URL:
        "postgresql://kami_user:local_pass@localhost:5432/kami_studio?schema=public",
      DIRECT_DATABASE_URL: "",
      AUTH_SECRET: "",
      STORAGE_ENDPOINT: "",
    });

    expect(env.NODE_ENV).toBe("development");
    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.resolvedDirectDatabaseUrl).toBe(env.DATABASE_URL);
    expect(env.AUTH_SECRET).toBeUndefined();
    expect(env.STORAGE_ENDPOINT).toBeUndefined();
  });

  it("rejects non-PostgreSQL DATABASE_URL values", () => {
    expect(() =>
      parseServerEnv({
        NODE_ENV: "development",
        DATABASE_URL: "mysql://root:pass@localhost:3306/kami",
      })
    ).toThrow(EnvConfigurationError);
  });

  it("requires a 32-byte base64 SERVER_ENCRYPTION_KEY and AUTH_SECRET in production", () => {
    expect(() =>
      parseServerEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://user:pass@ep-pooler.neon.tech/kami",
      })
    ).toThrow(EnvConfigurationError);

    expect(() =>
      parseServerEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://user:pass@ep-pooler.neon.tech/kami",
        DIRECT_DATABASE_URL: "postgresql://user:pass@ep-direct.neon.tech/kami",
        SERVER_ENCRYPTION_KEY: validKey32,
        RATE_LIMIT_SALT: "production-salt-1234",
      })
    ).toThrow(/AUTH_SECRET/);

    const prodEnv = parseServerEnv({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://user:pass@ep-pooler.neon.tech/kami",
      DIRECT_DATABASE_URL: "postgresql://user:pass@ep-direct.neon.tech/kami",
      SERVER_ENCRYPTION_KEY: validKey32,
      AUTH_SECRET: validAuthSecret,
      RATE_LIMIT_SALT: "production-salt-1234",
    });

    expect(prodEnv.SERVER_ENCRYPTION_KEY).toBe(validKey32);
    expect(prodEnv.AUTH_SECRET).toBe(validAuthSecret);
    expect(prodEnv.resolvedDirectDatabaseUrl).toContain("ep-direct.neon.tech");
  });

  it("keeps AUTH_SECRET optional outside production", () => {
    const devEnv = parseServerEnv({
      NODE_ENV: "development",
      DATABASE_URL:
        "postgresql://kami_user:local_pass@localhost:5432/kami_studio?schema=public",
      AUTH_SECRET: "",
    });
    expect(devEnv.AUTH_SECRET).toBeUndefined();
    expect(devEnv.RATE_LIMIT_STORE).toBe("memory");
  });

  it("rejects malformed SERVER_ENCRYPTION_KEY length", () => {
    expect(() =>
      parseServerEnv({
        NODE_ENV: "development",
        DATABASE_URL: "postgresql://user:pass@localhost:5432/kami",
        SERVER_ENCRYPTION_KEY: Buffer.from("too-short").toString("base64"),
      })
    ).toThrow(EnvConfigurationError);
  });
});

describe("Encryption key diagnostics (env.ts)", () => {
  const validKey32 = crypto.randomBytes(32).toString("base64");

  it("accepts a valid 32-byte Base64 key", () => {
    expect(describeEncryptionKeyProblem(validKey32)).toBeNull();
  });

  it("explains the openssl rand -hex 32 mistake", () => {
    const msg = describeEncryptionKeyProblem(crypto.randomBytes(32).toString("hex"));
    expect(msg).toContain("64 hex characters");
    expect(msg).toContain("openssl rand -base64 32");
  });

  it("explains the openssl rand -hex 16 mistake", () => {
    const msg = describeEncryptionKeyProblem(crypto.randomBytes(16).toString("hex"));
    expect(msg).toContain("32 hex characters");
  });

  it("gives the generation command for any other invalid value", () => {
    const msg = describeEncryptionKeyProblem("short");
    expect(msg).toContain("openssl rand -base64 32");
  });
});

describe("Shared Domain & Common Schemas", () => {
  it("defines the exact 9 Master Plan generation stages in order", () => {
    expect(GENERATION_STAGES).toHaveLength(9);
    expect(GENERATION_STAGES[0].code).toBe("IMAGE_UPLOADING");
    expect(GENERATION_STAGES[8].code).toBe("COMPLETED");
  });

  it("coerces pagination defaults and validates quality & stage bounds", () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, pageSize: 12 });
    expect(qualityLevelSchema.parse("STANDARD")).toBe("STANDARD");
    expect(generationStageNumberSchema.safeParse(9).success).toBe(true);
    expect(generationStageNumberSchema.safeParse(10).success).toBe(false);
  });
});
