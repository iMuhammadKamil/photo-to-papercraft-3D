import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_CONSTANTS } from "@/server/config/constants";
import { getServerEnv } from "@/server/config/env";
import {
  GOOGLE_OAUTH_CONSTANTS,
  buildGoogleAuthorizationUrl,
  buildOAuthStateCookieOptions,
  generateOAuthStateAndPkce,
  resolveGoogleOAuthConfig,
  sealOAuthStateCookie,
} from "@/server/auth/google-oauth";
import { withApiHandler } from "@/server/http/api-handler";
import { ServiceUnavailableError } from "@/server/http/errors";
import { getClientIp } from "@/server/http/request-utils";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";

export const GET = withApiHandler(async (request: NextRequest) => {
  const env = getServerEnv();
  await enforceRequestRateLimit(
    getClientIp(request),
    { bucket: "auth-google-start", ...AUTH_CONSTANTS.AUTH_RATE_LIMIT },
    env.RATE_LIMIT_SALT
  );

  let config: ReturnType<typeof resolveGoogleOAuthConfig>;
  try {
    config = resolveGoogleOAuthConfig(env);
  } catch (err) {
    if (request.headers.get("accept")?.includes("text/html")) {
      const loginUrl = new URL("/login", env.APP_URL);
      loginUrl.searchParams.set(
        "oauth_error",
        "Google sign-in is not configured yet. Please sign in with email or the demo account."
      );
      return NextResponse.redirect(loginUrl, { status: 302 });
    }
    throw err;
  }
  if (!config.tokenEncryptionKeyBase64) {
    throw new ServiceUnavailableError(
      "Server token encryption key is not configured; refusing to start OAuth sign-in.",
      false
    );
  }

  const returnTo = request.nextUrl.searchParams.get("returnTo");
  const { payload, codeChallenge } = generateOAuthStateAndPkce(returnTo);
  const sealedCookie = sealOAuthStateCookie(
    payload,
    config.stateEncryptionKeyBase64
  );

  const authUrl = buildGoogleAuthorizationUrl({
    clientId: config.clientId,
    redirectUri: config.redirectUri,
    state: payload.state,
    codeChallenge,
  });

  const response = NextResponse.redirect(authUrl, { status: 302 });
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(
    GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_NAME,
    sealedCookie,
    buildOAuthStateCookieOptions(
      Math.floor(GOOGLE_OAUTH_CONSTANTS.STATE_TTL_MS / 1000)
    )
  );
  return response;
});
