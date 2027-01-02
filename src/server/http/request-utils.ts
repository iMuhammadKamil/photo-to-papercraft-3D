import "server-only";
import { isIP } from "node:net";
import type { NextRequest } from "next/server";

function normalizeValidIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  return isIP(trimmed) !== 0 ? trimmed : null;
}

/**
 * Extracts the client IP safely from trusted proxy headers.
 * - Only trusts `CF-Connecting-IP` when `TRUST_CLOUDFLARE_PROXY=true` AND
 *   the value is a valid IPv4/IPv6 literal, so a spoofed header has no effect.
 * - Falls back to Vercel/standard `x-forwarded-for` (first valid IP) and `x-real-ip`.
 */
export function getClientIp(request: NextRequest): string {
  if (process.env.TRUST_CLOUDFLARE_PROXY === "true") {
    const cfIp = normalizeValidIp(request.headers.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
  }

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    const validFirst = normalizeValidIp(first);
    if (validFirst) return validFirst;
    if (first) return first;
  }

  const realIp = normalizeValidIp(request.headers.get("x-real-ip"));
  if (realIp) return realIp;

  return request.headers.get("x-real-ip")?.trim() || "unknown";
}
