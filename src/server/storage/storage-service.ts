import "server-only";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { CurrentAuth } from "@/server/auth/current-auth";
import { getServerEnv, type ServerEnv } from "@/server/config/env";
import {
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from "@/server/http/errors";
import {
  hashPayloadSha256,
  presignS3GetUrl,
  signS3Request,
  type S3CredentialsConfig,
} from "@/server/storage/s3-sigv4";

const SAFE_PRIVATE_KEY_REGEX = /^private\/[a-zA-Z0-9][a-zA-Z0-9/_.-]{0,500}$/;
const SAFE_PRIVATE_PREFIX_REGEX = /^private\/[a-zA-Z0-9][a-zA-Z0-9/_.-]{0,500}\/?$/;

export interface PutPrivateObjectInput {
  key: string;
  body: Uint8Array;
  contentType: string;
}

export interface RetrievedPrivateObject {
  key: string;
  body: Uint8Array;
  contentType: string;
  sizeBytes: number;
}

export interface SignedDownloadResult {
  url: string;
  expiresAt: Date;
  mode: "r2-presigned" | "supabase-signed" | "local-signed";
}

export interface StoragePort {
  readonly backend: "r2" | "supabase" | "local";
  putPrivateObject(input: PutPrivateObjectInput): Promise<{ key: string; sizeBytes: number }>;
  getPrivateObject(key: string): Promise<RetrievedPrivateObject>;
  deletePrivateObject(key: string): Promise<void>;
  deleteObjectsByPrefix(prefix: string): Promise<{ deletedCount: number }>;
  getSignedDownloadUrl(params: {
    key: string;
    expiresInSeconds?: number;
    downloadFileName?: string;
  }): Promise<SignedDownloadResult>;
}

/**
 * Enforces strict `private/...` key namespace and rejects every path-traversal
 * or control-character vector (`..`, `//`, `\`, NUL, leading dots).
 */
export function assertSafePrivateStorageKey(key: string): string {
  const trimmed = key.trim();
  if (
    !SAFE_PRIVATE_KEY_REGEX.test(trimmed) ||
    trimmed.endsWith("/") ||
    trimmed.includes("..") ||
    trimmed.includes("//")
  ) {
    throw new ValidationError("Invalid or unsafe private storage key.");
  }
  const segments = trimmed.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === ".." || seg.startsWith("."))) {
    throw new ValidationError("Invalid or unsafe private storage key segment.");
  }
  return trimmed;
}

export function assertSafePrivateStoragePrefix(prefix: string): string {
  const trimmed = prefix.trim();
  if (
    !SAFE_PRIVATE_PREFIX_REGEX.test(trimmed) ||
    trimmed.includes("..") ||
    trimmed.includes("//")
  ) {
    throw new ValidationError("Invalid or unsafe private storage prefix.");
  }
  const withoutTrailing = trimmed.replace(/\/$/, "");
  const segments = withoutTrailing.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === ".." || seg.startsWith("."))) {
    throw new ValidationError("Invalid or unsafe private storage prefix segment.");
  }
  return `${withoutTrailing}/`;
}

export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

export function parseListObjectsV2Xml(xml: string): {
  keys: string[];
  isTruncated: boolean;
  nextContinuationToken?: string;
} {
  const keys: string[] = [];
  const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
  let match: RegExpExecArray | null;
  while ((match = contentsRegex.exec(xml)) !== null) {
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(match[1]);
    if (keyMatch) {
      keys.push(decodeXmlEntities(keyMatch[1]));
    }
  }
  const isTruncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  const tokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(
    xml
  );
  return {
    keys,
    isTruncated,
    nextContinuationToken: tokenMatch
      ? decodeXmlEntities(tokenMatch[1])
      : undefined,
  };
}

export class R2PrivateStorageAdapter implements StoragePort {
  public readonly backend = "r2" as const;
  private readonly config: S3CredentialsConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: S3CredentialsConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  async putPrivateObject(
    input: PutPrivateObjectInput
  ): Promise<{ key: string; sizeBytes: number }> {
    const safeKey = assertSafePrivateStorageKey(input.key);
    const payloadHashHex = hashPayloadSha256(input.body);
    const signed = signS3Request({
      config: this.config,
      method: "PUT",
      objectKey: safeKey,
      headers: {
        "content-type": input.contentType,
        "content-length": String(input.body.byteLength),
      },
      payloadHashHex,
    });

    const resp = await this.fetchImpl(signed.url, {
      method: "PUT",
      headers: signed.headers,
      body: Buffer.from(input.body),
    });

    if (!resp.ok) {
      throw new ServiceUnavailableError(
        `Object storage write failed with HTTP ${resp.status}.`,
        resp.status >= 500 || resp.status === 429
      );
    }

    return { key: safeKey, sizeBytes: input.body.byteLength };
  }

  async getPrivateObject(key: string): Promise<RetrievedPrivateObject> {
    const safeKey = assertSafePrivateStorageKey(key);
    const signed = signS3Request({
      config: this.config,
      method: "GET",
      objectKey: safeKey,
    });

    const resp = await this.fetchImpl(signed.url, {
      method: "GET",
      headers: signed.headers,
    });

    if (resp.status === 404) {
      throw new NotFoundError("Stored file could not be found.");
    }
    if (!resp.ok) {
      throw new ServiceUnavailableError(
        `Object storage read failed with HTTP ${resp.status}.`,
        resp.status >= 500 || resp.status === 429
      );
    }

    const bytes = new Uint8Array(await resp.arrayBuffer());
    return {
      key: safeKey,
      body: bytes,
      contentType: resp.headers.get("content-type") ?? "application/octet-stream",
      sizeBytes: bytes.byteLength,
    };
  }

  async deletePrivateObject(key: string): Promise<void> {
    const safeKey = assertSafePrivateStorageKey(key);
    const signed = signS3Request({
      config: this.config,
      method: "DELETE",
      objectKey: safeKey,
    });

    const resp = await this.fetchImpl(signed.url, {
      method: "DELETE",
      headers: signed.headers,
    });

    if (resp.status === 404 || resp.status === 204 || resp.ok) {
      return;
    }

    throw new ServiceUnavailableError(
      `Object storage delete failed with HTTP ${resp.status}.`,
      resp.status >= 500 || resp.status === 429
    );
  }

  async deleteObjectsByPrefix(
    prefix: string
  ): Promise<{ deletedCount: number }> {
    const safePrefix = assertSafePrivateStoragePrefix(prefix);
    let continuationToken: string | undefined;
    let deletedCount = 0;

    do {
      const signedList = signS3Request({
        config: this.config,
        method: "GET",
        query: {
          "list-type": "2",
          prefix: safePrefix,
          ...(continuationToken
            ? { "continuation-token": continuationToken }
            : {}),
        },
      });

      const listResp = await this.fetchImpl(signedList.url, {
        method: "GET",
        headers: signedList.headers,
      });

      if (!listResp.ok) {
        throw new ServiceUnavailableError(
          `Object storage prefix listing failed with HTTP ${listResp.status}.`,
          listResp.status >= 500 || listResp.status === 429
        );
      }

      const parsed = parseListObjectsV2Xml(await listResp.text());
      for (const objectKey of parsed.keys) {
        if (!objectKey.startsWith(safePrefix)) continue;
        await this.deletePrivateObject(objectKey);
        deletedCount += 1;
      }

      continuationToken = parsed.isTruncated
        ? parsed.nextContinuationToken
        : undefined;
    } while (continuationToken);

    return { deletedCount };
  }

  async getSignedDownloadUrl(params: {
    key: string;
    expiresInSeconds?: number;
    downloadFileName?: string;
  }): Promise<SignedDownloadResult> {
    const safeKey = assertSafePrivateStorageKey(params.key);
    const presigned = presignS3GetUrl({
      config: this.config,
      objectKey: safeKey,
      expiresInSeconds: params.expiresInSeconds ?? 120,
      downloadFileName: params.downloadFileName,
    });
    return {
      url: presigned.url,
      expiresAt: presigned.expiresAt,
      mode: "r2-presigned",
    };
  }
}

export class LocalDevPrivateStorageAdapter implements StoragePort {
  public readonly backend = "local" as const;
  private readonly rootDir: string;
  private readonly appOrigin: string;
  private readonly signingSecret: string;

  constructor(options: {
    rootDir?: string;
    appOrigin?: string;
    signingSecret?: string;
  } = {}) {
    if (process.env.NODE_ENV === "production") {
      throw new ServiceUnavailableError(
        "Local filesystem storage adapter is forbidden in production.",
        false
      );
    }
    this.rootDir = path.resolve(
      /*turbopackIgnore: true*/
      options.rootDir ?? path.join(/*turbopackIgnore: true*/ process.cwd(), ".local-storage")
    );
    this.appOrigin = options.appOrigin ?? "http://localhost:3000";
    this.signingSecret =
      options.signingSecret ?? "kami-local-dev-storage-signing-secret";
  }

  private resolveContainedPath(safeRelative: string): string {
    const target = path.resolve(this.rootDir, ...safeRelative.split("/"));
    const rootWithSep = this.rootDir.endsWith(path.sep)
      ? this.rootDir
      : `${this.rootDir}${path.sep}`;
    if (target !== this.rootDir && !target.startsWith(rootWithSep)) {
      throw new ValidationError("Storage path escaped root boundary.");
    }
    return target;
  }

  async putPrivateObject(
    input: PutPrivateObjectInput
  ): Promise<{ key: string; sizeBytes: number }> {
    const safeKey = assertSafePrivateStorageKey(input.key);
    const filePath = this.resolveContainedPath(safeKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, input.body);
    await fs.writeFile(
      `${filePath}.meta.json`,
      JSON.stringify({ contentType: input.contentType }),
      "utf8"
    );
    return { key: safeKey, sizeBytes: input.body.byteLength };
  }

  async getPrivateObject(key: string): Promise<RetrievedPrivateObject> {
    const safeKey = assertSafePrivateStorageKey(key);
    const filePath = this.resolveContainedPath(safeKey);
    let body: Buffer;
    try {
      body = await fs.readFile(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        throw new NotFoundError("Stored file could not be found.");
      }
      throw err;
    }

    let contentType = "application/octet-stream";
    try {
      const rawMeta = await fs.readFile(`${filePath}.meta.json`, "utf8");
      const meta = JSON.parse(rawMeta) as { contentType?: string };
      if (typeof meta.contentType === "string") contentType = meta.contentType;
    } catch {
      // Ignore missing sidecar metadata
    }

    const bytes = new Uint8Array(body);
    return {
      key: safeKey,
      body: bytes,
      contentType,
      sizeBytes: bytes.byteLength,
    };
  }

  async deletePrivateObject(key: string): Promise<void> {
    const safeKey = assertSafePrivateStorageKey(key);
    const filePath = this.resolveContainedPath(safeKey);
    await fs.rm(filePath, { force: true });
    await fs.rm(`${filePath}.meta.json`, { force: true });
  }

  async deleteObjectsByPrefix(
    prefix: string
  ): Promise<{ deletedCount: number }> {
    const safePrefix = assertSafePrivateStoragePrefix(prefix);
    const dirPath = this.resolveContainedPath(safePrefix.replace(/\/$/, ""));

    let deletedCount = 0;
    async function countDataFiles(dir: string): Promise<void> {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
        throw err;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await countDataFiles(full);
        } else if (!entry.name.endsWith(".meta.json")) {
          deletedCount += 1;
        }
      }
    }

    await countDataFiles(dirPath);
    await fs.rm(dirPath, { recursive: true, force: true });
    return { deletedCount };
  }

  async getSignedDownloadUrl(params: {
    key: string;
    expiresInSeconds?: number;
    downloadFileName?: string;
  }): Promise<SignedDownloadResult> {
    const safeKey = assertSafePrivateStorageKey(params.key);
    const ttl = Math.min(
      300,
      Math.max(60, Math.floor(params.expiresInSeconds ?? 120))
    );
    const expiresAt = new Date(Date.now() + ttl * 1000);
    const expUnix = Math.floor(expiresAt.getTime() / 1000);
    const sig = crypto
      .createHmac("sha256", this.signingSecret)
      .update(`${safeKey}:${expUnix}:${params.downloadFileName ?? ""}`)
      .digest("hex");

    const url = new URL("/api/storage/local-download", this.appOrigin);
    url.searchParams.set("key", safeKey);
    url.searchParams.set("exp", String(expUnix));
    if (params.downloadFileName) {
      url.searchParams.set("filename", params.downloadFileName);
    }
    url.searchParams.set("sig", sig);

    return { url: url.toString(), expiresAt, mode: "local-signed" };
  }
}

export function resolveR2ConfigFromEnv(
  env: ServerEnv
): S3CredentialsConfig | null {
  const endpoint =
    env.STORAGE_ENDPOINT ??
    (env.R2_ACCOUNT_ID
      ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
      : undefined);

  if (!endpoint && !env.STORAGE_ACCESS_KEY_ID && !env.STORAGE_SECRET_ACCESS_KEY) {
    return null;
  }

  if (
    !endpoint ||
    !env.STORAGE_BUCKET_NAME ||
    !env.STORAGE_ACCESS_KEY_ID ||
    !env.STORAGE_SECRET_ACCESS_KEY
  ) {
    throw new ServiceUnavailableError(
      "Cloudflare R2 storage configuration is incomplete.",
      false
    );
  }

  return {
    endpoint,
    region: env.STORAGE_REGION || "auto",
    bucket: env.STORAGE_BUCKET_NAME,
    accessKeyId: env.STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
  };
}

/**
 * Resolves the private object storage adapter.
 * Production fails fast with 503 if Cloudflare R2 credentials are missing —
 * never silently writes private user assets to ephemeral serverless disk.
 */
export class SupabasePrivateStorageAdapter implements StoragePort {
  public readonly backend = "supabase" as const;
  private readonly baseUrl: string;
  private readonly bucket: string;
  private readonly serviceRoleKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    url: string;
    serviceRoleKey: string;
    bucket: string;
    fetchImpl?: typeof fetch;
  }) {
    this.baseUrl = options.url.replace(/\/+$/, "");
    this.bucket = options.bucket;
    this.serviceRoleKey = options.serviceRoleKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
      ...extra,
    };
  }

  private encodeKey(safeKey: string): string {
    return safeKey.split("/").map(encodeURIComponent).join("/");
  }

  async putPrivateObject(
    input: PutPrivateObjectInput
  ): Promise<{ key: string; sizeBytes: number }> {
    const safeKey = assertSafePrivateStorageKey(input.key);
    const resp = await this.fetchImpl(
      `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${this.encodeKey(safeKey)}`,
      {
        method: "POST",
        headers: this.headers({
          "Content-Type": input.contentType || "application/octet-stream",
          "x-upsert": "true",
        }),
        body: Buffer.from(input.body),
      }
    );
    if (!resp.ok) {
      throw new ServiceUnavailableError(
        `Supabase Storage upload failed with HTTP ${resp.status}.`,
        true
      );
    }
    return { key: safeKey, sizeBytes: input.body.byteLength };
  }

  async getPrivateObject(key: string): Promise<RetrievedPrivateObject> {
    const safeKey = assertSafePrivateStorageKey(key);
    const resp = await this.fetchImpl(
      `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${this.encodeKey(safeKey)}`,
      { method: "GET", headers: this.headers() }
    );
    if (resp.status === 404 || resp.status === 400) {
      throw new NotFoundError("Stored object was not found.");
    }
    if (!resp.ok) {
      throw new ServiceUnavailableError(
        `Supabase Storage read failed with HTTP ${resp.status}.`,
        true
      );
    }
    const body = new Uint8Array(await resp.arrayBuffer());
    return {
      key: safeKey,
      body,
      contentType: resp.headers.get("content-type") || "application/octet-stream",
      sizeBytes: body.byteLength,
    };
  }

  async deletePrivateObject(key: string): Promise<void> {
    const safeKey = assertSafePrivateStorageKey(key);
    const resp = await this.fetchImpl(
      `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}`,
      {
        method: "DELETE",
        headers: this.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({ prefixes: [safeKey] }),
      }
    );
    if (resp.status === 404) return;
    if (!resp.ok) {
      throw new ServiceUnavailableError(
        `Supabase Storage delete failed with HTTP ${resp.status}.`,
        true
      );
    }
  }

  async deleteObjectsByPrefix(prefix: string): Promise<{ deletedCount: number }> {
    const safePrefix = assertSafePrivateStoragePrefix(prefix).replace(/\/+$/, "");
    const files: string[] = [];
    const queue = [safePrefix];

    while (queue.length > 0) {
      const dir = queue.shift()!;
      for (let offset = 0; ; offset += 100) {
        const resp = await this.fetchImpl(
          `${this.baseUrl}/storage/v1/object/list/${encodeURIComponent(this.bucket)}`,
          {
            method: "POST",
            headers: this.headers({ "Content-Type": "application/json" }),
            body: JSON.stringify({ prefix: dir, limit: 100, offset }),
          }
        );
        if (!resp.ok) {
          throw new ServiceUnavailableError(
            `Supabase Storage list failed with HTTP ${resp.status}.`,
            true
          );
        }
        const rows = (await resp.json()) as Array<{ name: string; id: string | null }>;
        for (const row of rows) {
          const full = dir ? `${dir}/${row.name}` : row.name;
          if (row.id === null) queue.push(full);
          else files.push(full);
        }
        if (rows.length < 100) break;
      }
    }

    for (let i = 0; i < files.length; i += 100) {
      const batch = files.slice(i, i + 100);
      const resp = await this.fetchImpl(
        `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}`,
        {
          method: "DELETE",
          headers: this.headers({ "Content-Type": "application/json" }),
          body: JSON.stringify({ prefixes: batch }),
        }
      );
      if (!resp.ok && resp.status !== 404) {
        throw new ServiceUnavailableError(
          `Supabase Storage batch delete failed with HTTP ${resp.status}.`,
          true
        );
      }
    }
    return { deletedCount: files.length };
  }

  async getSignedDownloadUrl(params: {
    key: string;
    expiresInSeconds?: number;
    downloadFileName?: string;
  }): Promise<SignedDownloadResult> {
    const safeKey = assertSafePrivateStorageKey(params.key);
    const expiresIn = Math.min(Math.max(params.expiresInSeconds ?? 300, 30), 3600);
    const resp = await this.fetchImpl(
      `${this.baseUrl}/storage/v1/object/sign/${encodeURIComponent(this.bucket)}/${this.encodeKey(safeKey)}`,
      {
        method: "POST",
        headers: this.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({ expiresIn }),
      }
    );
    if (!resp.ok) {
      throw new ServiceUnavailableError(
        `Supabase Storage sign failed with HTTP ${resp.status}.`,
        true
      );
    }
    const data = (await resp.json()) as { signedURL?: string };
    if (!data.signedURL) {
      throw new ServiceUnavailableError("Supabase Storage did not return a signed URL.", true);
    }
    const signedUrl = new URL(
      data.signedURL.startsWith("/storage/v1")
        ? `${this.baseUrl}${data.signedURL}`
        : `${this.baseUrl}/storage/v1${data.signedURL.startsWith("/") ? "" : "/"}${data.signedURL}`
    );
    if (params.downloadFileName) {
      signedUrl.searchParams.set("download", params.downloadFileName);
    }
    return {
      url: signedUrl.toString(),
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      mode: "supabase-signed",
    };
  }
}

export function createStorageService(
  env: ServerEnv = getServerEnv(),
  options: { fetchImpl?: typeof fetch; localRootDir?: string } = {}
): StoragePort {
  const r2Config = resolveR2ConfigFromEnv(env);
  if (r2Config) {
    return new R2PrivateStorageAdapter(r2Config, options.fetchImpl);
  }

  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    return new SupabasePrivateStorageAdapter({
      url: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: env.STORAGE_BUCKET_NAME || "kami-papercraft-private",
      fetchImpl: options.fetchImpl,
    });
  }

  if (env.NODE_ENV === "production") {
    throw new ServiceUnavailableError(
      "Private object storage (Cloudflare R2 or Supabase Storage) is required in production.",
      false
    );
  }

  return new LocalDevPrivateStorageAdapter({
    rootDir: options.localRootDir,
    appOrigin: new URL(env.APP_URL).origin,
    signingSecret:
      env.AUTH_SECRET ?? env.SERVER_ENCRYPTION_KEY ?? env.RATE_LIMIT_SALT,
  });
}

/**
 * Enforces Master Plan §17.1 & §16.4 private project read ACLs:
 * - Projects are private by default (`isPrivate: true`).
 * - Anonymous & guest callers cannot read private projects (`401`).
 * - Registered users can only read their own projects (`403`), except active
 *   `ADMIN` users inspecting for read-only support/troubleshooting (§16.4).
 */
export function assertProjectReadAccess(
  project: { userId: string; isPrivate?: boolean },
  auth: CurrentAuth
): { accessMode: "owner" | "admin-readonly" } {
  if (auth.kind !== "user") {
    throw new UnauthorizedError(
      "Authentication is required to access private project files."
    );
  }

  if (auth.user.id === project.userId) {
    return { accessMode: "owner" };
  }

  if (auth.user.role === "ADMIN") {
    return { accessMode: "admin-readonly" };
  }

  throw new ForbiddenError("You do not have permission to access this project.");
}

/**
 * Enforces owner-only mutation/deletion ACLs: per Master Plan §16.4, even
 * administrators cannot edit or delete users' saved projects by default.
 */
export function assertProjectOwnerMutationAccess(
  project: { userId: string },
  auth: CurrentAuth
): void {
  if (auth.kind !== "user") {
    throw new UnauthorizedError();
  }
  if (auth.user.id !== project.userId) {
    throw new ForbiddenError(
      "Only the project owner can modify or delete this project."
    );
  }
}
