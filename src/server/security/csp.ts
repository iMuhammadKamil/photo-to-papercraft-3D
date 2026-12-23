/**
 * Staged Content-Security-Policy rollout.
 *
 * Stage 1 (current default): the policy is attached as
 * `Content-Security-Policy-Report-Only` on every response — browsers evaluate
 * it and surface violations in the console (or a configured report collector)
 * without blocking anything. Next.js, Three.js, auth flows and storage
 * integrations keep working unconditionally.
 *
 * Stage 2: set CSP_ENFORCE=true once violation reports are clean — the same
 * policy is then attached as the enforcing `Content-Security-Policy` header.
 *
 * The module is dependency-free (process.env read directly) so the Next 16
 * proxy/middleware runtime can use it alongside node handlers.
 */

export interface CspDirectives {
  /** True when the policy targets production (no unsafe-eval, upgrade-insecure-requests). */
  production: boolean;
  /** Report-only stage excludes unsafe-eval in production to surface violations for it. */
  allowEval: boolean;
}

export function buildCspPolicy({ production, allowEval }: CspDirectives): string {
  const scriptSrc = ["'self'", "'unsafe-inline'", ...(allowEval ? ["'unsafe-eval'"] : [])];
  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    // Next.js injects inline styles; React Three Fiber styles the canvas inline.
    "style-src 'self' 'unsafe-inline'",
    // Generated artifacts and sheet previews: signed https URLs (R2), blobs and data URLs.
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    // WebGL/three.js may use blob workers; fonts are self-hosted or data URLs.
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    // Signed storage URLs, SSE (same-origin), print iframe (about:blank/blob).
    "connect-src 'self' https:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    ...(production ? ["upgrade-insecure-requests"] : []),
  ];
  return directives.join("; ") + ";";
}

export function resolveCspHeaders(options: {
  production: boolean;
  cspEnforce?: string | undefined;
}): Record<string, string> {
  const enforce = options.cspEnforce === "true" || options.cspEnforce === "1";
  const policy = buildCspPolicy({
    production: options.production,
    // Development toolchains (Turbopack/HMR) require eval; the production
    // report-only policy intentionally omits it so reports show what a
    // strict enforcement would break.
    allowEval: !options.production,
  });

  if (enforce) {
    return { "Content-Security-Policy": policy };
  }
  return { "Content-Security-Policy-Report-Only": policy };
}
