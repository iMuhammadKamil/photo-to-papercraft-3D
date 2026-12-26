import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_CONSTANTS, REQUEST_ID_HEADER } from "@/server/config/constants";
import { getServerEnv } from "@/server/config/env";
import { getDbClient } from "@/server/db/client";
import {
  GOOGLE_OAUTH_CONSTANTS,
  buildOAuthStateCookieOptions,
  exchangeGoogleCodeForTokens,
  fetchVerifiedGoogleUserInfo,
  resolveGoogleOAuthConfig,
  upsertGoogleUserAndAccount,
  verifyAndUnsealOAuthStateCookie,
} from "@/server/auth/google-oauth";
import {
  buildSessionCookieOptions,
  createUserSession,
} from "@/server/auth/session-service";
import { apiErrorFromUnknown, resolveRequestId } from "@/server/http/api-response";
import { ServiceUnavailableError, UnauthorizedError, ValidationError } from "@/server/http/errors";
import { getClientIp } from "@/server/http/request-utils";
import { enforceRequestRateLimit } from "@/server/security/rate-limit";

function clearOAuthStateCookie(response: NextResponse): NextResponse {
  response.cookies.set(
    GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_NAME,
    "",
    buildOAuthStateCookieOptions(0)
  );
  return response;
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = resolveRequestId(request.headers);

  try {
    const env = getServerEnv();
    await enforceRequestRateLimit(
      getClientIp(request),
      { bucket: "auth-google-callback", ...AUTH_CONSTANTS.AUTH_RATE_LIMIT },
      env.RATE_LIMIT_SALT
    );

    const config = resolveGoogleOAuthConfig(env);
    if (!config.tokenEncryptionKeyBase64) {
      throw new ServiceUnavailableError(
        "Server token encryption key is not configured; refusing to store OAuth credentials.",
        false
      );
    }

    const oauthError = request.nextUrl.searchParams.get("error");
    if (oauthError) {
      throw new UnauthorizedError("Google sign-in was canceled or denied.");
    }

    const code = request.nextUrl.searchParams.get("code")?.trim();
    const returnedState = request.nextUrl.searchParams.get("state")?.trim();
    const encryptedCookie = request.cookies.get(
      GOOGLE_OAUTH_CONSTANTS.STATE_COOKIE_NAME
    )?.value;

    // Validate one-time state + PKCE cookie before touching Google endpoints
    const statePayload = verifyAndUnsealOAuthStateCookie(
      encryptedCookie,
      returnedState,
      config.stateEncryptionKeyBase64
    );

    if (!code) {
      throw new ValidationError("Missing Google authorization code.");
    }

    const tokens = await exchangeGoogleCodeForTokens({
      code,
      codeVerifier: statePayload.codeVerifier,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      redirectUri: config.redirectUri,
    });

    const profile = await fetchVerifiedGoogleUserInfo(tokens.access_token);
    const db = getDbClient();

    const user = await upsertGoogleUserAndAccount({
      db,
      profile,
      tokens,
      tokenEncryptionKeyBase64: config.tokenEncryptionKeyBase64,
    });

    const session = await createUserSession(db, user.id, {
      ipAddress: getClientIp(request),
      userAgent: request.headers.get("user-agent"),
    });

    const destination = new URL(statePayload.returnTo, config.appOrigin);
    const response = NextResponse.redirect(destination, { status: 302 });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set(REQUEST_ID_HEADER, requestId);

    clearOAuthStateCookie(response);
    response.cookies.set(
      AUTH_CONSTANTS.USER_SESSION_COOKIE,
      session.token,
      buildSessionCookieOptions(AUTH_CONSTANTS.USER_SESSION_TTL_MS)
    );
    return response;
  } catch (err) {
    // Always expire the state cookie on first callback attempt (prevents replay)
    if (request.headers.get("accept")?.includes("text/html")) {
      const appOrigin = process.env.APP_URL || request.nextUrl.origin;
      const loginUrl = new URL("/login", appOrigin);
      loginUrl.searchParams.set(
        "oauth_error",
        err instanceof Error ? err.message : "Google sign-in could not be completed."
      );
      return clearOAuthStateCookie(NextResponse.redirect(loginUrl, { status: 302 }));
    }
    const errorResponse = apiErrorFromUnknown(err, { requestId });
    return clearOAuthStateCookie(errorResponse);
  }
}
