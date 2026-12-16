import "server-only";
import type { NextRequest } from "next/server";

/** Extracts the best-effort client IP from proxy headers (Vercel-compatible). */
export function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim();
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}
