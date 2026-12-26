import "server-only";
import { z } from "zod";

const emptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    schema.optional()
  );

const postgresUrlSchema = z
  .string()
  .trim()
  .refine(
    (url) =>
      url.startsWith("postgresql://") || url.startsWith("postgres://"),
    {
      message:
        "Must be a valid PostgreSQL connection URL starting with postgresql:// or postgres://",
    }
  );

/**
 * Detects the two most common wrong formats so the operator gets an
 * actionable message instead of a generic validation failure (the #1 cause
 * of "registration/login/OAuth all broken at once").
 *
 * A Base64 32-byte key is exactly 44 chars and ends with '='.
 * `openssl rand -hex 32` yields 64 hex chars (decodes to 48 bytes — rejected).
 */
export function describeEncryptionKeyProblem(
  val: string
): string | null {
  const trimmed = val.trim();
  const buf = Buffer.from(trimmed, "base64");
  if (buf.length === 32) return null;
  const base =
    "SERVER_ENCRYPTION_KEY must be a Base64-encoded 32-byte key (44 base64 chars).";
  if (trimmed.length === 64 && /^[0-9a-fA-F]+$/.test(trimmed)) {
    return `${base} The provided value is 64 hex characters (openssl rand -hex 32 format) — regenerate with: openssl rand -base64 32`;
  }
  if (trimmed.length === 32 && /^[0-9a-fA-F]+$/.test(trimmed)) {
    return `${base} The provided value is 32 hex characters (openssl rand -hex 16 format) — regenerate with: openssl rand -base64 32`;
  }
  return `${base} Generate one with: openssl rand -base64 32`;
}

const base64Key32BytesSchema = z
  .string()
  .trim()
  .superRefine((val, ctx) => {
    const problem = describeEncryptionKeyProblem(val);
    if (problem) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
    }
  });

export const serverEnvSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    APP_URL: z.string().url().default("http://localhost:3000"),
    NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    // PostgreSQL (Local Docker Postgres 16 or Neon Pooled + Direct URLs)
    DATABASE_URL: postgresUrlSchema,
    DIRECT_DATABASE_URL: emptyToUndefined(postgresUrlSchema),

    // Security
    SERVER_ENCRYPTION_KEY: emptyToUndefined(base64Key32BytesSchema),
    RATE_LIMIT_SALT: z
      .string()
      .trim()
      .min(8, "RATE_LIMIT_SALT must be at least 8 characters.")
      .default("kami-local-rate-limit-salt"),

    // Rate-limit store: per-process memory (default) or shared PostgreSQL
    // sliding window, safe across multiple application instances.
    RATE_LIMIT_STORE: z.enum(["memory", "postgres"]).default("memory"),

    // Phase 2+: Auth & Cloudflare R2 Storage (optional in Phase 1)
    AUTH_SECRET: emptyToUndefined(z.string().min(16)),
    GOOGLE_CLIENT_ID: emptyToUndefined(z.string()),
    GOOGLE_CLIENT_SECRET: emptyToUndefined(z.string()),

    R2_ACCOUNT_ID: emptyToUndefined(z.string()),
    STORAGE_ENDPOINT: emptyToUndefined(z.string().url()),
    STORAGE_REGION: z.string().default("auto"),
    STORAGE_BUCKET_NAME: z.string().default("kami-papercraft-private"),
    STORAGE_ACCESS_KEY_ID: emptyToUndefined(z.string()),
    STORAGE_SECRET_ACCESS_KEY: emptyToUndefined(z.string()),
    SUPABASE_URL: emptyToUndefined(z.string().url()),
    SUPABASE_SERVICE_ROLE_KEY: emptyToUndefined(z.string().min(20)),

    // AI Providers (optional in Phase 1; existing preset mode works when unset)
    GEMINI_API_KEY: emptyToUndefined(z.string()),
    GOOGLE_API_KEY: emptyToUndefined(z.string()),
    BACKUP_VISION_PROVIDER: emptyToUndefined(z.string()),
    BACKUP_VISION_API_KEY: emptyToUndefined(z.string()),
    PRIMARY_3D_PROVIDER: emptyToUndefined(z.string()),
    PRIMARY_3D_API_KEY: emptyToUndefined(z.string()),
    BACKUP_3D_PROVIDER: emptyToUndefined(z.string()),
    BACKUP_3D_API_KEY: emptyToUndefined(z.string()),

    // Railway Worker & Transactional Notifications (optional in Phase 1)
    WORKER_BASE_URL: emptyToUndefined(z.string().url()),
    WORKER_SHARED_SECRET: emptyToUndefined(z.string().min(16)),
    RESEND_API_KEY: emptyToUndefined(z.string()),
    EMAIL_FROM: z.string().email().default("noreply@example.com"),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production" && !data.SERVER_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["SERVER_ENCRYPTION_KEY"],
        message: "SERVER_ENCRYPTION_KEY is required in production.",
      });
    }

    if (data.NODE_ENV === "production" && !data.AUTH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["AUTH_SECRET"],
        message: "AUTH_SECRET is required in production.",
      });
    }

    const r2Values = [
      ["STORAGE_ENDPOINT", data.STORAGE_ENDPOINT ?? (data.R2_ACCOUNT_ID ? `https://${data.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : undefined)],
      ["STORAGE_ACCESS_KEY_ID", data.STORAGE_ACCESS_KEY_ID],
      ["STORAGE_SECRET_ACCESS_KEY", data.STORAGE_SECRET_ACCESS_KEY],
    ] as const;

    const anyR2Provided =
      Boolean(data.R2_ACCOUNT_ID) ||
      Boolean(data.STORAGE_ENDPOINT) ||
      Boolean(data.STORAGE_ACCESS_KEY_ID) ||
      Boolean(data.STORAGE_SECRET_ACCESS_KEY);

    if (anyR2Provided) {
      for (const [key, val] of r2Values) {
        if (!val) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} is required when configuring R2/S3 object storage.`,
          });
        }
      }
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema> & {
  resolvedDirectDatabaseUrl: string;
};

export class EnvConfigurationError extends Error {
  public readonly issues: Record<string, string[]>;

  constructor(issues: Record<string, string[]>) {
    const formatted = Object.entries(issues)
      .map(([key, msgs]) => `${key}: ${msgs.join(", ")}`)
      .join("; ");
    super(`Invalid server environment configuration (${formatted})`);
    this.name = "EnvConfigurationError";
    this.issues = issues;
  }
}

export function parseServerEnv(
  rawEnv: Record<string, string | undefined> = process.env
): ServerEnv {
  const parsed = serverEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors as Record<
      string,
      string[]
    >;
    throw new EnvConfigurationError(fieldErrors);
  }

  return {
    ...parsed.data,
    resolvedDirectDatabaseUrl:
      parsed.data.DIRECT_DATABASE_URL ?? parsed.data.DATABASE_URL,
  };
}

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (!cachedEnv) {
    cachedEnv = parseServerEnv(process.env);
  }
  return cachedEnv;
}

export function resetServerEnvCacheForTests(): void {
  cachedEnv = null;
}
