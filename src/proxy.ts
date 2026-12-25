import { NextResponse, type NextRequest } from "next/server";
import { resolveCspHeaders } from "@/server/security/csp";
import {
  isAllowedMutationOrigin,
  isMutatingMethod,
} from "@/server/security/origin";

const REQUEST_ID_HEADER = "x-request-id";

export function proxy(request: NextRequest): NextResponse {
  const existingId = request.headers.get(REQUEST_ID_HEADER)?.trim();
  const requestId =
    existingId && existingId.length <= 128
      ? existingId
      : globalThis.crypto.randomUUID();

  // CSRF defense-in-depth: a mutating request that carries an Origin header
  // must originate from this deployment (or the configured app URL). Requests
  // without an Origin (curl, the HMAC worker) are unaffected.
  if (isMutatingMethod(request.method)) {
    const allowed = isAllowedMutationOrigin({
      method: request.method,
      originHeader: request.headers.get("origin"),
      requestHost:
        request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
      appUrl: process.env.APP_URL ?? null,
      nextPublicAppUrl: process.env.NEXT_PUBLIC_APP_URL ?? null,
    });
    if (!allowed) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "CSRF_ORIGIN_MISMATCH",
            message: "Request origin is not allowed for this operation.",
          },
        },
        { status: 403, headers: { "x-request-id": requestId } }
      );
    }
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(REQUEST_ID_HEADER, requestId);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set(REQUEST_ID_HEADER, requestId);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "SAMEORIGIN");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );
  // HSTS only behind production HTTPS; dev/test responses stay unchanged.
  const isProduction = process.env.NODE_ENV === "production";
  if (isProduction) {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=63072000; includeSubDomains"
    );
  }

  // Staged CSP: report-only until CSP_ENFORCE=true flips it to enforcing.
  // Nothing is ever blocked in report-only mode, so Next.js, Three.js, auth
  // and storage integrations keep working unconditionally.
  const cspHeaders = resolveCspHeaders({
    production: isProduction,
    cspEnforce: process.env.CSP_ENFORCE,
  });
  for (const [header, value] of Object.entries(cspHeaders)) {
    response.headers.set(header, value);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
