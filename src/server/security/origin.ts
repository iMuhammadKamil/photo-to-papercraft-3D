/**
 * Same-origin enforcement for mutating requests (CSRF defense-in-depth).
 *
 * The session cookie already uses `SameSite=Lax` + `HttpOnly`, which stops
 * cross-site requests from carrying a victim's session. This module closes
 * the remaining login-CSRF hole (a cross-site POST that SETS a session in
 * the victim's browser) and adds explicit origin enforcement for every
 * mutating request.
 *
 * Rules:
 * - GET/HEAD/OPTIONS are never blocked (safe methods, no CSRF surface).
 * - A request WITHOUT an `Origin` header is allowed: non-browser clients
 *   (curl, the HMAC-authenticated background worker, health probes) do not
 *   send one, and CSRF requires a browser context.
 * - A request WITH an `Origin` header must match one of the trusted hosts:
 *   the request's own `Host`/`x-forwarded-host` (covers dev ports, Vercel
 *   production and preview deployments automatically) or the configured
 *   `APP_URL` / `NEXT_PUBLIC_APP_URL` (custom domains behind proxies).
 *
 * The module is dependency-free (URL parsing only) so the Next 16
 * proxy/middleware runtime can use it alongside node handlers.
 */

export interface OriginCheckInput {
  method: string;
  originHeader: string | null;
  requestHost: string | null;
  appUrl: string | null;
  nextPublicAppUrl: string | null;
}

/** Methods that can mutate state and therefore require origin checks. */
export function isMutatingMethod(method: string): boolean {
  const m = method.toUpperCase();
  return m !== "GET" && m !== "HEAD" && m !== "OPTIONS";
}

function normalizedHostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Host headers are bare ("example.com", "localhost:3000"); origins are
  // full URLs ("https://example.com"). Normalize both to host[:port].
  try {
    return new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`)
      .host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Returns true when the mutating request may proceed.
 * Never throws — a malformed Origin header is treated as a mismatch.
 */
export function isAllowedMutationOrigin({
  method,
  originHeader,
  requestHost,
  appUrl,
  nextPublicAppUrl,
}: OriginCheckInput): boolean {
  if (!isMutatingMethod(method)) return true;
  if (!originHeader) return true;

  const originHost = normalizedHostOf(originHeader);
  if (!originHost) return false;

  const trustedHosts = [
    normalizedHostOf(requestHost),
    normalizedHostOf(appUrl),
    normalizedHostOf(nextPublicAppUrl),
  ].filter((h): h is string => h !== null);

  // If we somehow have no trusted host configured, fall back to comparing
  // against the request host only — with no request host either, block.
  if (trustedHosts.length === 0) return false;

  return trustedHosts.includes(originHost);
}
