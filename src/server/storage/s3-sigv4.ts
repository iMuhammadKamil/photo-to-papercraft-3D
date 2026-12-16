import "server-only";
import crypto from "node:crypto";

export interface S3CredentialsConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface SignS3RequestInput {
  config: S3CredentialsConfig;
  method: "GET" | "PUT" | "DELETE" | "HEAD";
  objectKey?: string;
  query?: Record<string, string | undefined>;
  headers?: Record<string, string>;
  payloadHashHex?: string;
  now?: Date;
}

const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";
const EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** RFC 3986 strict percent-encoding required by AWS Signature Version 4. */
export function awsUriEncode(input: string, encodeSlash = true): string {
  let out = "";
  const bytes = Buffer.from(input, "utf8");
  for (const b of bytes) {
    const ch = String.fromCharCode(b);
    if (
      (ch >= "A" && ch <= "Z") ||
      (ch >= "a" && ch <= "z") ||
      (ch >= "0" && ch <= "9") ||
      ch === "_" ||
      ch === "-" ||
      ch === "~" ||
      ch === "."
    ) {
      out += ch;
    } else if (ch === "/" && !encodeSlash) {
      out += "/";
    } else {
      out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return out;
}

export function formatAmzDates(date: Date): {
  amzDate: string;
  dateStamp: string;
} {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso, // YYYYMMDDTHHMMSSZ
    dateStamp: iso.slice(0, 8), // YYYYMMDD
  };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256HexStr(data: string | Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function deriveSigV4SigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service = "s3"
): Buffer {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

function buildCanonicalUri(
  endpointPathname: string,
  bucket: string,
  objectKey?: string
): string {
  const base = endpointPathname.replace(/\/+$/, "");
  const segments = [
    ...(base ? base.split("/").filter(Boolean) : []),
    bucket,
    ...(objectKey ? objectKey.split("/") : []),
  ];
  return `/${segments.map((s) => awsUriEncode(s, true)).join("/")}`;
}

function buildCanonicalQueryString(
  query: Record<string, string | undefined> = {}
): string {
  const pairs: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    pairs.push([awsUriEncode(k, true), awsUriEncode(v, true)]);
  }
  pairs.sort((a, b) =>
    a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1
  );
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
}

/**
 * Signs an S3 / Cloudflare R2 path-style HTTP request with AWS Signature V4.
 */
export function signS3Request(input: SignS3RequestInput): {
  url: string;
  headers: Record<string, string>;
} {
  const now = input.now ?? new Date();
  const { amzDate, dateStamp } = formatAmzDates(now);
  const endpointUrl = new URL(input.config.endpoint);
  const canonicalUri = buildCanonicalUri(
    endpointUrl.pathname,
    input.config.bucket,
    input.objectKey
  );
  const canonicalQuery = buildCanonicalQueryString(input.query);
  const payloadHash = input.payloadHashHex ?? EMPTY_SHA256;

  const lowerHeaders = new Map<string, string>();
  lowerHeaders.set("host", endpointUrl.host);
  lowerHeaders.set("x-amz-content-sha256", payloadHash);
  lowerHeaders.set("x-amz-date", amzDate);

  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      lowerHeaders.set(k.toLowerCase().trim(), v.trim());
    }
  }

  const sortedHeaderNames = [...lowerHeaders.keys()].sort();
  const canonicalHeaders = sortedHeaderNames
    .map((k) => `${k}:${lowerHeaders.get(k)}\n`)
    .join("");
  const signedHeaders = sortedHeaderNames.join(";");

  const canonicalRequest = [
    input.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${input.config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256HexStr(canonicalRequest),
  ].join("\n");

  const signingKey = deriveSigV4SigningKey(
    input.config.secretAccessKey,
    dateStamp,
    input.config.region,
    "s3"
  );
  const signature = hmacSha256(signingKey, stringToSign).toString("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${input.config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {};
  for (const [k, v] of lowerHeaders.entries()) {
    if (k === "host") continue; // fetch sets Host automatically from URL
    outHeaders[k] = v;
  }
  outHeaders["authorization"] = authorization;

  const fullUrl = `${endpointUrl.origin}${canonicalUri}${
    canonicalQuery ? `?${canonicalQuery}` : ""
  }`;
  return { url: fullUrl, headers: outHeaders };
}

/**
 * Creates a short-lived presigned GET URL for private object downloads
 * (Master Plan §13.3 & §17.1: bounded 60..300 seconds TTL).
 */
export function presignS3GetUrl(params: {
  config: S3CredentialsConfig;
  objectKey: string;
  expiresInSeconds: number;
  downloadFileName?: string;
  now?: Date;
}): { url: string; expiresAt: Date } {
  const ttl = Math.min(300, Math.max(60, Math.floor(params.expiresInSeconds)));
  const now = params.now ?? new Date();
  const { amzDate, dateStamp } = formatAmzDates(now);
  const endpointUrl = new URL(params.config.endpoint);
  const canonicalUri = buildCanonicalUri(
    endpointUrl.pathname,
    params.config.bucket,
    params.objectKey
  );
  const credentialScope = `${dateStamp}/${params.config.region}/s3/aws4_request`;

  const query: Record<string, string | undefined> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${params.config.accessKeyId}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(ttl),
    "X-Amz-SignedHeaders": "host",
    ...(params.downloadFileName
      ? {
          "response-content-disposition": `attachment; filename="${params.downloadFileName.replace(/["\\\r\n]/g, "_")}"`,
        }
      : {}),
  };

  const canonicalQuery = buildCanonicalQueryString(query);
  const canonicalRequest = [
    "GET",
    canonicalUri,
    canonicalQuery,
    `host:${endpointUrl.host}\n`,
    "host",
    UNSIGNED_PAYLOAD,
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256HexStr(canonicalRequest),
  ].join("\n");

  const signingKey = deriveSigV4SigningKey(
    params.config.secretAccessKey,
    dateStamp,
    params.config.region,
    "s3"
  );
  const signature = hmacSha256(signingKey, stringToSign).toString("hex");

  return {
    url: `${endpointUrl.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`,
    expiresAt: new Date(now.getTime() + ttl * 1000),
  };
}

export function hashPayloadSha256(body: Uint8Array): string {
  return sha256HexStr(body);
}
